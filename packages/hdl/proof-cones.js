// A support is an untrusted hint. Lean checks the original module and IR,
// then proves the selected observations for arbitrary full input valuations.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual, promisify } from 'node:util';
import { parseUniqueJson } from '../core/json-text.js';
import { compareLogic } from '../equivalence/index.js';
import { evaluateLogic, topologicalNodes } from '../logic/index.js';
import {
  completeGoal,
  coneGoals,
  coneChecker,
  frontend,
  methodOf,
  pinGoals,
} from './cone-binding.js';
import { candidate } from './proof.js';

const run = promisify(execFile);
const sha = (value) => createHash('sha256').update(value).digest('hex');
const expected = (names) =>
  names.map((name) => "'" + name + "' does not depend on any axioms").join('\n');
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
    if (!existing) gates.set(key, { id: gates.size, op, inputs });
    refs.set(id, gates.get(key).id);
  }
  return new Map(
    graph.ports.filter((p) => p.direction === 'output').map((p) => [p.name, refs.get(p.source)]),
  );
}

// Estimate work once for each output. The support walk visits shared nodes
// once per cone. Structural equality needs no enumeration above the bound.
export function planCones(files, outputs) {
  return planning(parseUniqueJson(files['candidate.json'], 1_000_000), outputs).plan;
}

// Look for a conjunction of input levels that forces one outcome. Lean
// independently checks every name and polarity on both expanded terms.
function mask(nodes, root, high, visit, levels) {
  const stack = [[root, high]];
  while (stack.length) {
    if (!visit()) return false;
    const [id, wanted] = stack.pop();
    if (typeof id === 'string') {
      levels?.set(id, wanted);
      continue;
    }
    const { op, inputs } = nodes[id];
    if (op === 'not') stack.push([inputs[0], !wanted]);
    else {
      const inputsHigh = op === 'and' || op === 'nand';
      if (!inputsHigh && op !== 'or' && op !== 'nor') return false;
      if (wanted !== (op === 'and' || op === 'nor')) return false;
      stack.push([inputs[0], inputsHigh], [inputs[1], inputsHigh]);
    }
  }
  return true;
}

// Use the same direct input of the outer AND as Lean, trying the actual
// output first. The remaining terms must be affine for both input values.
function parity(nodes, roots, visit) {
  let enable;
  for (const id of roots) {
    if (typeof id === 'string' || nodes[id].op !== 'and') continue;
    enable = nodes[id].inputs.find((x) => typeof x === 'string');
    if (enable !== undefined) break;
  }
  const stack = roots.toReversed();
  while (stack.length) {
    // Charge both branches even if one later simplifies to zero.
    if (!visit() || (enable !== undefined && !visit())) return;
    const id = stack.pop();
    if (typeof id === 'string') continue;
    const { op, inputs } = nodes[id];
    if (op === 'and') {
      if (enable === undefined || !inputs.includes(enable)) return;
    } else if (op !== 'xor' && op !== 'not' && op !== 'zero' && op !== 'one') return;
    stack.push(...inputs);
  }
  return { enable };
}

function planning(input, outputs, replayHashes) {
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
    expanded = 0,
    bytes = 0,
    rows = 0;
  const recorded = replayHashes && methodOf(replayHashes);
  // An optional expansion of a shared graph can exhaust its own budget
  // without preventing a later output's linear support walk.
  const expand = () => ++expanded <= workLimit;
  let method = recorded;
  const requested = new Set(outputs ?? names);
  const plan = names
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
      if (support.length <= inputLimit || ids.every((id) => id === ids[0]))
        return { name, support };
      if (ids[0] !== ids[1]) return { name, support, reason: 'SUPPORT_LIMIT' };
      // Count every expanded term, including repeated references to
      // shared subgraphs. The mask rule never enumerates assignments.
      if (support.length > inputLimit + 1) {
        // A failed expansion alone does not select ConeLiterals. Replay its
        // cost even if the receipt used only the original checker.
        const eligible = [true, false].some((v) => ids.every((id) => mask(nodes, id, v, expand)));
        if (eligible && (!replayHashes || recorded === 'literals' || recorded === 'parity')) {
          method ??= 'literals';
          return { name, support };
        }
        // Failed probes also consume the expansion budget. Record the
        // checker before probing so a partial replay charges the same work
        // to this output and to any later masks.
        if (expanded <= workLimit && (!replayHashes || recorded === 'parity')) {
          method = 'parity';
          if (parity(nodes, ids, expand)) return { name, support };
        }
        return { name, support, reason: expanded > workLimit ? 'PLAN_LIMIT' : 'SUPPORT_LIMIT' };
      }
      // Only the independent comparison may fix one variable. Account
      // for both branches at full cost, even if Lean prunes them early.
      if (replayHashes && !recorded) return { name, support, reason: 'SUPPORT_LIMIT' };
      rows += 2 * 2 ** inputLimit;
      return { name, support, ...(rows > workLimit && { reason: 'PLAN_LIMIT' }) };
    });
  return { plan, method: method ?? (rows > 0 ? 'split' : undefined) };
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

// A failed Lean invocation is not a counterexample. Search the two
// readbacks for a concrete row, then rerun that row on both full graphs.
// This diagnostic can guide a split but can never certify an output.
function mismatch(input, pending) {
  if (!input.reference || !pending.length) return;
  let remaining = workLimit;
  function project(graph) {
    const ports = new Map(graph.ports.map((p) => [p.name, p]));
    const index = new Map(graph.nodes.map((n) => [n.id, n]));
    return ({ name, support }) => {
      const port = ports.get(name);
      const nodes = [];
      const ids = new Set([port.source]);
      for (const id of ids) {
        const node = index.get(id);
        if (node) {
          nodes.push(node);
          for (const arg of node.args) ids.add(arg);
        }
      }
      return { ...graph, nodes, ports: [...support.map((n) => ports.get(n)), port] };
    };
  }
  const a = input.actual.logic;
  const b = input.reference.logic;
  // Identical readbacks cannot yield a witness. Replaying a large shared
  // expression at every port can exhaust the budget before a faulty port.
  const gates = new Map();
  const ports = [index(a, gates), index(b, gates)];
  const seen = new Set();
  const outputs = pending.filter(({ name }) => {
    const left = ports[0].get(name);
    const right = ports[1].get(name);
    if (left === right) return false;
    const key = JSON.stringify([left, right]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (!outputs.length) return;
  function confirm(name, bits) {
    const inputs = Object.fromEntries(
      a.ports.filter((p) => p.direction === 'input').map((p) => [p.name, bits.get(p.name) ?? 0]),
    );
    const actual = evaluateLogic(a, inputs)[name];
    const reference = evaluateLogic(b, inputs)[name];
    if (actual !== reference) return { output: name, inputs, actual, reference };
  }
  function tryRow(name, bits) {
    remaining -= a.ports.length + b.ports.length + a.nodes.length + b.nodes.length;
    if (remaining >= 0) return confirm(name, bits);
  }
  // For each mask, try making it hold, setting unconstrained inputs
  // first low, then high. This also catches a missing negative literal.
  const wide = outputs.filter((p) => p.support.length > inputLimit);
  if (wide.length) {
    const nodes = [...gates.values()];
    for (const { name, support } of wide) {
      for (const v of [true, false]) {
        const levels = [new Map(), new Map()];
        if (!ports.every((p, i) => mask(nodes, p.get(name), v, () => --remaining >= 0, levels[i])))
          continue;
        for (const fixed of levels) {
          for (const other of [false, true]) {
            const bits = new Map(support.map((id) => [id, Number(fixed.get(id) ?? other)]));
            const row = tryRow(name, bits);
            if (row || remaining < 0) return row;
          }
        }
        break;
      }
      // For each enable value, an affine mismatch affects the all-zero
      // row or a single other input. Replay both complete readbacks.
      const probe =
        support.length > inputLimit + 1 &&
        parity(
          nodes,
          ports.map((p) => p.get(name)),
          () => --remaining >= 0,
        );
      if (probe) {
        const { enable } = probe;
        for (const level of enable === undefined ? [0] : [0, 1]) {
          for (const high of [undefined, ...support]) {
            if (high !== undefined && high === enable) continue;
            const bits = new Map();
            if (enable !== undefined) bits.set(enable, level);
            if (high !== undefined) bits.set(high, 1);
            const row = tryRow(name, bits);
            if (row || remaining < 0) return row;
          }
        }
      }
      if (remaining < 0) return;
    }
  }
  // For a single cut, try sparse witnesses on both sides.
  for (const { name, support } of outputs) {
    if (support.length !== inputLimit + 1) continue;
    const [pivot, ...rest] = support;
    for (const value of [0, 1])
      for (const high of [undefined, ...rest]) {
        const bits = new Map([[pivot, value]]);
        if (high !== undefined) bits.set(high, 1);
        const row = tryRow(name, bits);
        if (row || remaining < 0) return row;
      }
  }
  const left = project(a);
  const right = project(b);
  for (const output of outputs) {
    const { name, support } = output;
    if (support.length > inputLimit) continue;
    const x = left(output);
    const y = right(output);
    const cost = 2 ** support.length * (support.length + 2 + x.nodes.length + y.nodes.length);
    if (cost > remaining) continue;
    remaining -= cost;
    const match = compareLogic(x, y);
    if (match.status !== 'FAIL') continue;
    const row = confirm(name, new Map(Object.entries(match.counterexample.inputs)));
    if (row) return row;
  }
}

// An unsuccessful batch grants no credit. On each retry also prove every
// earlier success, keeping one audited Lean theorem for the final subset.
export async function checkBatches(plan, check, signal, initialMs, locate) {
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
    const hint = reason === 'CHECK_FAILED' ? locate?.() : undefined;
    const index = hint === undefined ? -1 : batch.findIndex((p) => p.name === hint);
    const mid = index < 0 ? Math.floor(batch.length / 2) : Math.max(1, index);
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
async function modules({ modules: groups, chunked }) {
  const sources = {};
  for (const [folder, list] of groups)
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
  if (sources['ConeActual.lean']) {
    await compile('ConePrune');
    if (sources['ConeSplit.lean']) await compile('ConeSplit');
    if (sources['ConeLiterals.lean']) await compile('ConeLiterals');
    if (sources['ConeParity.lean']) await compile('ConeParity');
    await compile('ConeActual');
  }
  if (wired) {
    // Keep the kernel processes serial so their memory peaks do not overlap.
    await compile('Encoded');
    await compile('PinLogic');
    await compile('ConeInputs');
    if (sources['ConeLookup.lean']) await compile('ConeLookup');
    await compile('ConeBoard');
  } else await compile('ConeInputs');
  // Only the expanded schedules are shared. Each retry checks its own
  // output subset, input supports, equality, bindings and axiom audit.
  if (sources['ConePrepared.lean']) await compile('ConePrepared');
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
    goals: chosen.length ? coneGoals(methodOf(hashes), physical !== undefined, complete) : [],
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

function resultFor(record, hint) {
  if (record.complete) return { status: 'PROVED', certificate: record };
  const unknown = record.outputs.filter((p) => p.reason);
  const unfinished = unknown.filter((p) => retryReasons.has(p.reason));
  const failure = unfinished[0];
  // A later retry can exhaust its budget before reaching the faulty
  // bit. Keep its Lean status and the independently evaluated row.
  const witness = hint === undefined && failure ? mismatch(record.candidate, unfinished) : hint;
  const extra =
    witness && unfinished.some((p) => p.name === witness.output) ? { counterexample: witness } : {};
  if (failure && unknown.length === record.outputs.length)
    return { status: 'UNKNOWN', reason: failure.reason, outputs: record.outputs, ...extra };
  return {
    status: unknown.length === record.outputs.length ? 'UNKNOWN' : 'PARTIAL',
    reason: failure?.reason ?? (unknown.length ? 'CONE_LIMIT' : 'OUTPUT_SUBSET'),
    certificate: record,
    ...extra,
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
  const { plan, method } = planning(input, outputs, replayHashes);
  const goals = coneGoals(method);
  const wired = physical !== undefined;
  // Two small files can still build a large joint proof. Charge both to
  // the byte threshold and check the reference in its own kernel process.
  const chunked =
    !!method ||
    Buffer.byteLength(files['actual.v']) + Buffer.byteLength(files['reference.v']) > 6 * 1024;
  const checker = coneChecker({
    wired,
    reference: input.reference !== null,
    hashes: replayHashes,
    method,
    chunked,
  });
  if (!checker) throw Error('Cone module binding changed');
  const sources = await modules(checker);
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
    let hint;
    function locate() {
      if (hint === undefined) {
        const pending = plan.filter((p) => !p.reason);
        hint = mismatch(input, pending) ?? null;
      }
      return hint?.output;
    }
    const chosen = await checkBatches(
      plan,
      async (selected, deadline) => {
        await writeFile(join(dir, 'cones.json'), JSON.stringify(selected));
        await compile('ConeCircuit', [], deadline);
        await compile('ConeAudit', goals, deadline);
        if (physical !== undefined) await compile('ConePins', pinGoals, deadline);
        if (selected.length === count) await compile('ConeFull', [completeGoal], deadline);
      },
      signal,
      initialMs,
      locate,
    );
    if (afterAudit && chosen.length) await afterAudit(dir, compile, goals);
    return resultFor(certificate(files, input, plan, hashes, physical), hint);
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
  const input = JSON.parse(files['candidate.json']);
  const { plan } = planning(input, recorded, proof.hashes);
  for (const [i, p] of plan.entries()) {
    const reason = proof.outputs[i].reason;
    if (!p.reason && retryReasons.has(reason)) p.reason = reason;
  }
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
  if (!result.certificate)
    throw Object.assign(Error('Cone verification did not finish: ' + result.reason), {
      counterexample: result.counterexample,
    });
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
