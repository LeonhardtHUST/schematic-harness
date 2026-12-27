// A support is an untrusted hint. Lean checks the original module and IR,
// then proves the selected observations for arbitrary full input valuations.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual, promisify } from 'node:util';
import { parseUniqueJson } from '../core/json-text.js';
import { topologicalNodes } from '../logic/index.js';
import { candidate } from './proof.js';

const run = promisify(execFile);
const sha = (value) => createHash('sha256').update(value).digest('hex');
const frontend = [
  'Lexer',
  'Grammar',
  'Scalar',
  'Equations',
  'Equivalence',
  'Validation',
  'ReadArtifact',
];
const scaled = ['ConeIndex', 'ConeTheory', 'ConeInputs', 'ConeCircuit', 'ConeAudit', 'ConeFull'];
const targets = [
  'HDL.accepted',
  'HDL.parseScalar',
  'HDL.total',
  'HDL.uniqueOutputs',
  'Scaled.expandEq',
  'Scaled.scheduling',
  'Scaled.localCorrect',
  'Scaled.observations',
  'Scaled.verified',
  'Scaled.full',
  'ConeInputs.base',
  'ConeCircuit.evidence',
  'ConeCircuit.correct',
  'ConeAudit.binding',
];
const expected = (names) =>
  names.map((name) => "'" + name + "' does not depend on any axioms").join('\n');
const completeGoal = 'ConeCircuit.complete';
const inputLimit = 16;
const workLimit = 1_000_000;

function index(graph, gates) {
  const refs = new Map();
  for (const port of graph.ports) if (port.direction === 'input') refs.set(port.name, port.name);
  for (const { id, op, args } of topologicalNodes(graph)) {
    const inputs = args.map((arg) => refs.get(arg));
    const key = JSON.stringify([op, ...inputs]);
    const existing = gates.get(key);
    if (!existing) gates.set(key, { id: gates.size, inputs });
    refs.set(id, gates.get(key).id);
  }
  return new Map(
    graph.ports.filter((p) => p.direction === 'output').map((p) => [p.name, refs.get(p.source)]),
  );
}

// Estimate work once for each output. Shared nodes are visited at most once
// per cone. Structural equality needs no enumeration, even above the bound.
export function planCones(files, outputs) {
  const input = parseUniqueJson(files['candidate.json'], 1_000_000);
  const gates = new Map();
  const graphs = [input.actual.logic, input.diagram];
  if (input.reference !== null) graphs.push(input.reference.logic);
  const ports = graphs.map((g) => index(g, gates));
  const nodes = [...gates.values()];
  const names = [...ports[0].keys()];
  if (
    outputs !== undefined &&
    (!Array.isArray(outputs) ||
      !outputs.length ||
      new Set(outputs).size !== outputs.length ||
      outputs.some((name) => !ports[0].has(name)))
  )
    throw Error('Select distinct output names from the exported module');
  let visits = 0,
    bytes = 0;
  const requested = new Set(outputs ?? names);
  return names
    .filter((name) => requested.has(name))
    .map((name) => {
      const ids = ports.map((p) => p.get(name));
      if (ids.includes(undefined)) return { name, support: [], reason: 'PORT_MISMATCH' };
      const inputs = new Set(),
        seen = new Set(),
        stack = [...ids];
      while (stack.length) {
        if (++visits > workLimit) return { name, support: [], reason: 'PLAN_LIMIT' };
        const id = stack.pop();
        if (typeof id === 'string') inputs.add(id);
        else if (!seen.has(id)) {
          seen.add(id);
          stack.push(...nodes[id].inputs);
        }
      }
      const support = [...inputs].sort();
      bytes += JSON.stringify(support).length;
      if (bytes > workLimit) return { name, support: [], reason: 'PLAN_LIMIT' };
      const over = support.length > inputLimit && ids.some((id) => id !== ids[0]);
      return { name, support, ...(over && { reason: 'SUPPORT_LIMIT' }) };
    });
}

function failed(error) {
  return error.killed ||
    error.timedOut ||
    /excessive memory|maximum heartbeats|stack overflow|deep recursion/i.test(
      String(error.stdout) + error.stderr,
    )
    ? 'LIMIT'
    : 'CHECK_FAILED';
}

async function stage(dir, files, lean, signal) {
  const env = { LEAN_PATH: dir };
  for (const k of [
    'PATH',
    'SystemRoot',
    'WINDIR',
    'TEMP',
    'TMP',
    'HOME',
    'USERPROFILE',
    'ELAN_HOME',
  ])
    if (process.env[k]) env[k] = process.env[k];
  async function exec(args) {
    const { stdout, stderr } = await run(lean, args, {
      cwd: dir,
      env,
      signal,
      windowsHide: true,
      timeout: 120000,
      killSignal: 'SIGKILL',
      maxBuffer: 256 * 1024,
    });
    return (stdout + stderr).replaceAll('\r\n', '\n').trim();
  }
  if (!(await exec(['--version'])).startsWith('Lean (version 4.8.0,'))
    throw Error('Lean 4.8.0 required');
  const hashes = {};
  async function save(name, content) {
    hashes[name] = sha(content);
    await writeFile(join(dir, name), content, { flag: 'wx' });
  }
  for (const name of ['actual.v', 'reference.v', 'candidate.json']) await save(name, files[name]);
  for (const [folder, list] of [
    ['frontend', frontend],
    ['scaled', scaled],
  ])
    for (const name of list) {
      const file = name + '.lean';
      await save(
        file,
        await readFile(new URL('../../formal/lean/' + folder + '/' + file, import.meta.url)),
      );
    }
  async function compile(name, goals = []) {
    const log = await exec([
      '-s',
      '65536',
      '-j',
      '1',
      '-M',
      '1536',
      '-o',
      name + '.olean',
      name + '.lean',
    ]);
    if (log !== expected(goals)) throw Error('Unexpected Lean output in ' + name);
  }
  for (const name of [...frontend, 'ConeIndex', 'ConeTheory', 'ConeInputs']) await compile(name);
  return { hashes, save, compile };
}

function certificate(files, input, plan, hashes) {
  const chosen = plan.filter((p) => !p.reason);
  const all = input.actual.logic.ports.filter((p) => p.direction === 'output');
  const complete = chosen.length === all.length;
  return {
    format: 'hdl-cones/1',
    lean: '4.8.0',
    goals: complete ? [...targets, completeGoal] : chosen.length ? [...targets] : [],
    axioms: [],
    hashes: { ...hashes, 'cones.json': sha(JSON.stringify(chosen)) },
    candidate: input,
    source: files['actual.v'],
    reference: files['reference.v'] || null,
    outputs: plan.map((p) => ({ ...p, status: p.reason ? 'UNKNOWN' : 'PROVED' })),
    complete,
  };
}

export async function proveCones(files, { lean = 'lean', signal, outputs } = {}, afterAudit) {
  const input = parseUniqueJson(files['candidate.json'], 1_000_000);
  if (
    !isDeepStrictEqual(
      files,
      candidate(files['actual.v'], input.diagram, files['reference.v'] || undefined),
    )
  )
    throw Error('Proof input or binding changed');
  const plan = planCones(files, outputs);
  const chosen = plan.filter((p) => !p.reason);
  const dir = await mkdtemp(join(tmpdir(), 'hdl-cones-'));
  try {
    const { hashes, save, compile } = await stage(dir, files, lean, signal);
    await save('cones.json', JSON.stringify(chosen));
    const record = certificate(files, input, plan, hashes);
    if (chosen.length) {
      await compile('ConeCircuit');
      await compile('ConeAudit', targets);
      if (record.complete) await compile('ConeFull', [completeGoal]);
      if (afterAudit) await afterAudit(dir, compile, targets);
    }
    return record.complete
      ? { status: 'PROVED', certificate: record }
      : {
          status: chosen.length ? 'PARTIAL' : 'UNKNOWN',
          reason: plan.some((p) => p.reason) ? 'CONE_LIMIT' : 'OUTPUT_SUBSET',
          certificate: record,
        };
  } catch (error) {
    if (signal?.aborted || error.code === 'ENOENT' || afterAudit) throw error;
    const reason = failed(error);
    return {
      status: 'UNKNOWN',
      reason,
      outputs: plan.map((p) => ({
        name: p.name,
        support: p.support,
        status: 'UNKNOWN',
        reason: p.reason ?? reason,
      })),
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// Even a single-output replay must reject a changed source, script, graph,
// support, advertised result or coverage claim in the supplied record.
export async function replayCones(proof, { outputs, ...options } = {}) {
  if (proof?.format !== 'hdl-cones/1' || !Array.isArray(proof.outputs))
    throw Error('Expected hdl-cones/1');
  const files = candidate(proof.source, proof.candidate?.diagram, proof.reference ?? undefined);
  const recorded = proof.outputs.map((p) => p.name);
  const plan = planCones(files, recorded);
  const input = JSON.parse(files['candidate.json']);
  if (
    !isDeepStrictEqual(certificate(files, input, plan, proof.hashes), proof) ||
    Object.entries(files).some(([k, v]) => proof.hashes?.[k] !== sha(v))
  )
    throw Error('Cone input or binding changed');
  if (outputs?.some((name) => !recorded.includes(name)))
    throw Error('Output outside recorded scope');
  const result = await proveCones(files, { ...options, outputs: outputs ?? recorded });
  if (!result.certificate) throw Error('Cone verification did not finish: ' + result.reason);
  if (!isDeepStrictEqual(certificate(files, input, plan, result.certificate.hashes), proof))
    throw Error('Cone replay differs');
  return result;
}
