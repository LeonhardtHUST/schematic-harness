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
const scaled = [
  'ConeIndex',
  'ConeSchedule',
  'ConeTheory',
  'ConeInputs',
  'ConeCircuit',
  'ConeAudit',
  'ConeFull',
];
const targets = [
  'HDL.accepted',
  'HDL.parseScalar',
  'HDL.total',
  'HDL.uniqueOutputs',
  'Scaled.expandEq',
  'Scaled.scheduling',
  'Scaled.readyEq',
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
const pinGoals = ['ConeBoard.checkEq', 'ConePins.correct', 'ConePins.binding'];
const retryReasons = new Set(['LIMIT', 'CHECK_FAILED', 'RETRY_LIMIT']);
const inputLimit = 16;
const workLimit = 1_000_000;
const timeoutMs = 120_000;

function checkInitialLimit(ms) {
  if (ms !== undefined && (!Number.isSafeInteger(ms) || ms < 1 || ms > timeoutMs))
    throw Error('Initial batch limit must be an integer from 1 to 120000 ms');
}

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

// An unsuccessful batch grants no credit. On each retry also prove every
// earlier success, keeping one audited Lean theorem for the final subset.
export async function checkBatches(plan, check, signal, initialMs) {
  checkInitialLimit(initialMs);
  let accepted = [];
  let attempts = 0;
  let deadline;
  async function visit(batch, priorFailure) {
    if (!batch.length) return;
    signal?.throwIfAborted();
    if (attempts >= 13 || (deadline !== undefined && performance.now() >= deadline)) {
      for (const output of batch) output.reason = 'RETRY_LIMIT';
      return;
    }
    let reason = priorFailure;
    if (!reason) {
      const selected = [...accepted, ...batch];
      try {
        attempts++;
        const until =
          deadline !== undefined
            ? Math.min(deadline, performance.now() + 30_000)
            : initialMs === undefined
              ? undefined
              : performance.now() + initialMs;
        await check(selected, until);
        signal?.throwIfAborted();
        if (until !== undefined && performance.now() >= until)
          throw Object.assign(Error('Batch time exhausted'), { timedOut: true });
        accepted = selected;
        return;
      } catch (error) {
        if (signal?.aborted || error.code === 'ENOENT') throw error;
        reason = failed(error);
        deadline ??= performance.now() + timeoutMs;
      }
    }
    if (batch.length === 1) {
      batch[0].reason = reason;
      return;
    }
    const mid = Math.floor(batch.length / 2);
    const before = accepted.length;
    await visit(batch.slice(0, mid));
    // If the left half passed, the new prefix plus the right half is
    // exactly the failed batch. Split it without spending the same budget twice.
    await visit(batch.slice(mid), accepted.length === before + mid ? reason : undefined);
  }
  await visit(plan.filter((p) => !p.reason));
  return accepted;
}

// The first wired receipts predate ConeLookup. Only a replay can select
// their frozen checker. File paths always come from this local list.
async function modules(wired, legacy, chunked) {
  const sources = {};
  const board = legacy ? 'scaled/legacy' : chunked ? 'scaled/wide' : 'scaled';
  for (const [folder, list] of [
    ['frontend', frontend],
    ['scaled', scaled],
    ['scaled', chunked ? ['ConeBytes'] : []],
    ['physical', wired ? ['Encoded', 'PinLogic'] : []],
    ['scaled', wired && !legacy ? ['ConeLookup'] : []],
    [board, wired ? ['ConeBoard'] : []],
    ['scaled', wired ? ['ConePins'] : []],
  ])
    for (const name of list) {
      const file = name + '.lean';
      sources[file] = await readFile(
        new URL('../../formal/lean/' + folder + '/' + file, import.meta.url),
      );
    }
  // Install the bounded byte quotation only in this build. The certificate
  // hashes the actual compiled reader, including the fixed import.
  if (chunked)
    sources['ReadArtifact.lean'] = Buffer.concat([
      Buffer.from('import ConeBytes\n'),
      sources['ReadArtifact.lean'],
    ]);
  return sources;
}

async function stage(dir, files, lean, signal, physical, sources) {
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
  async function exec(args, deadline) {
    const timeout = deadline === undefined ? timeoutMs : Math.ceil(deadline - performance.now());
    if (timeout <= 0) throw Object.assign(Error('Batch time exhausted'), { timedOut: true });
    const { stdout, stderr } = await run(lean, args, {
      cwd: dir,
      env,
      signal,
      windowsHide: true,
      timeout,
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
  const wired = physical !== undefined;
  if (wired) {
    const rows = JSON.stringify(physical);
    if (!Array.isArray(physical) || Buffer.byteLength(rows) > 8 * 1024 * 1024)
      throw Error('Invalid electrical table');
    await save('physical.json', rows);
  }
  for (const [name, bytes] of Object.entries(sources)) await save(name, bytes);
  async function compile(name, goals = [], deadline) {
    const log = await exec(
      ['-s', '65536', '-j', '1', '-M', '1536', '-o', name + '.olean', name + '.lean'],
      deadline,
    );
    if (log !== expected(goals)) throw Error('Unexpected Lean output in ' + name);
  }
  for (const name of [...frontend, 'ConeIndex', 'ConeSchedule', 'ConeTheory']) {
    if (name === 'ReadArtifact' && sources['ConeBytes.lean']) await compile('ConeBytes');
    await compile(name);
  }
  if (wired) {
    // Wait for both independent builds to exit before workspace cleanup,
    // including when one branch fails or the caller cancels the request.
    await compile('Encoded');
    const branches = await Promise.allSettled([compile('PinLogic'), compile('ConeInputs')]);
    for (const result of branches) if (result.status === 'rejected') throw result.reason;
    if (sources['ConeLookup.lean']) await compile('ConeLookup');
    await compile('ConeBoard');
  } else await compile('ConeInputs');
  return { hashes, compile };
}

function certificate(files, input, plan, hashes, physical) {
  const chosen = plan.filter((p) => !p.reason);
  const all = input.actual.logic.ports.filter((p) => p.direction === 'output');
  const complete = chosen.length === all.length;
  const skipped = plan.filter((p) => retryReasons.has(p.reason));
  const binding = { ...hashes, 'cones.json': sha(JSON.stringify(chosen)) };
  if (skipped.length) binding['skipped.json'] = sha(JSON.stringify(skipped));
  else delete binding['skipped.json'];
  return {
    format: 'hdl-cones/1',
    lean: '4.8.0',
    goals: chosen.length
      ? [
          ...targets,
          ...(physical === undefined ? [] : pinGoals),
          ...(complete ? [completeGoal] : []),
        ]
      : [],
    ...(physical === undefined ? {} : { physical }),
    axioms: [],
    hashes: binding,
    candidate: input,
    source: files['actual.v'],
    reference: files['reference.v'] || null,
    outputs: plan.map((p) => ({ ...p, status: p.reason ? 'UNKNOWN' : 'PROVED' })),
    complete,
  };
}

function resultFor(record) {
  if (record.complete) return { status: 'PROVED', certificate: record };
  const unknown = record.outputs.filter((p) => p.reason);
  const failure = unknown.find((p) => retryReasons.has(p.reason));
  if (failure && unknown.length === record.outputs.length)
    return { status: 'UNKNOWN', reason: failure.reason, outputs: record.outputs };
  return {
    status: unknown.length === record.outputs.length ? 'UNKNOWN' : 'PARTIAL',
    reason: failure?.reason ?? (unknown.length ? 'CONE_LIMIT' : 'OUTPUT_SUBSET'),
    certificate: record,
  };
}

export function proveCones(files, options = {}, afterAudit) {
  return verify(files, options, afterAudit);
}

async function verify(
  files,
  { lean = 'lean', signal, outputs, physical, initialMs },
  afterAudit,
  replayHashes,
) {
  checkInitialLimit(initialMs);
  const input = parseUniqueJson(files['candidate.json'], 1_000_000);
  if (
    !isDeepStrictEqual(
      files,
      candidate(files['actual.v'], input.diagram, files['reference.v'] || undefined),
    )
  )
    throw Error('Proof input or binding changed');
  if (physical !== undefined) physical = structuredClone(physical);
  const plan = planCones(files, outputs);
  const wired = physical !== undefined;
  const legacy = wired && replayHashes && !Object.hasOwn(replayHashes, 'ConeLookup.lean');
  // Use bounded literals before the flat cons chain approaches the kernel
  // recursion limit. A replay must reproduce the recorded reader exactly.
  const chunked = replayHashes
    ? Object.hasOwn(replayHashes, 'ConeBytes.lean')
    : [files['actual.v'], files['reference.v']].some((s) => Buffer.byteLength(s) > 6 * 1024);
  if (legacy && chunked) throw Error('Cone module binding changed');
  const sources = await modules(wired, legacy, chunked);
  if (replayHashes) {
    const local = Object.fromEntries(
      Object.entries(sources).map(([file, bytes]) => [file, sha(bytes)]),
    );
    const recorded = Object.fromEntries(
      Object.entries(replayHashes).filter(([file]) => file.endsWith('.lean')),
    );
    if (!isDeepStrictEqual(local, recorded)) throw Error('Cone module binding changed');
  }
  const dir = await mkdtemp(join(tmpdir(), 'hdl-cones-'));
  try {
    const { hashes, compile } = await stage(dir, files, lean, signal, physical, sources);
    const count = input.actual.logic.ports.filter((p) => p.direction === 'output').length;
    const chosen = await checkBatches(
      plan,
      async (selected, deadline) => {
        await writeFile(join(dir, 'cones.json'), JSON.stringify(selected));
        await compile('ConeCircuit', [], deadline);
        await compile('ConeAudit', targets, deadline);
        if (physical !== undefined) await compile('ConePins', pinGoals, deadline);
        if (selected.length === count) await compile('ConeFull', [completeGoal], deadline);
      },
      signal,
      initialMs,
    );
    if (afterAudit && chosen.length) await afterAudit(dir, compile, targets);
    return resultFor(certificate(files, input, plan, hashes, physical));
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
  for (const [i, p] of plan.entries()) {
    const reason = proof.outputs[i].reason;
    if (!p.reason && retryReasons.has(reason)) p.reason = reason;
  }
  const input = JSON.parse(files['candidate.json']);
  if (
    (proof.physical === undefined
      ? proof.hashes?.['physical.json'] !== undefined
      : proof.hashes?.['physical.json'] !== sha(JSON.stringify(proof.physical))) ||
    !isDeepStrictEqual(certificate(files, input, plan, proof.hashes, proof.physical), proof) ||
    Object.entries(files).some(([k, v]) => proof.hashes?.[k] !== sha(v))
  )
    throw Error('Cone input or binding changed');
  if (outputs?.some((name) => !recorded.includes(name)))
    throw Error('Output outside recorded scope');
  // Runtime limits may differ across machines. Recheck all positive claims,
  // retaining diagnostics only as history. Explicit selection can retry them.
  const proved = plan.filter((p) => !p.reason).map((p) => p.name);
  const scope = outputs ?? (proof.hashes['skipped.json'] && proved.length ? proved : recorded);
  const result = await verify(
    files,
    { ...options, outputs: scope, physical: proof.physical },
    undefined,
    proof.hashes,
  );
  if (!result.certificate) throw Error('Cone verification did not finish: ' + result.reason);
  const fresh = certificate(files, input, plan, result.certificate.hashes, proof.physical);
  if (!isDeepStrictEqual(fresh, proof)) throw Error('Cone replay differs');
  if (outputs) return result;
  if (
    !isDeepStrictEqual(
      result.certificate.outputs.filter((p) => p.status === 'PROVED').map((p) => p.name),
      proved,
    )
  )
    throw Error('Cone verification did not finish: ' + result.reason);
  return resultFor(fresh);
}
