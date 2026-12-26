// Rebuild the checked proof modules from this checkout in an empty directory.
// Only UTF-8 data crosses from a caller-supplied artifact directory.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseUniqueJson } from '../../../packages/core/json-text.js';
import { compareLogic } from '../../../packages/equivalence/index.js';
import { readVerilog } from '../../../packages/hdl/read-verilog.js';
import { validateLogicIR } from '../../../packages/logic/index.js';
import {
  checkScheduleBudget,
  scheduleLimit,
  sourceLimit,
  witnessLimit,
  witnessTokens,
} from '../../../packages/logic/schedule.js';

const [, , flag, input, folder] = process.argv;
const single = flag === '--check';
assert.ok(
  single ? process.argv.length === 5 : process.argv.length === 2,
  'Usage: node formal/lean/schedule/replay.mjs [--check FILE.v DIRECTORY]',
);
const cwd = mkdtempSync(join(tmpdir(), 'lean-schedule-'));
const local = (file) => join(cwd, file);
const save = (file, data) => writeFileSync(local(file), data);
const hashes = {};
const rules = [
  'Schedule.commute',
  'Schedule.swapCorrect',
  'Schedule.replayCorrect',
  'Schedule.topology',
  'Schedule.discard',
  'Schedule.compose',
  'VerifySchedule.linked',
  'VerifySchedule.initial',
  'VerifySchedule.between',
  'VerifySchedule.expansion',
  'VerifySchedule.readback',
  'VerifySchedule.wellOrdered',
  'VerifySchedule.erased',
  'VerifySchedule.equivalent',
  'AuditSchedule.binding',
];
const specification = ['Shuffle.portsCorrect', 'Shuffle.functional'];

let total = 0;
function stage(path, file) {
  const stat = lstatSync(path);
  const max = file.endsWith('.v') ? sourceLimit : witnessLimit;
  assert.ok(stat.isFile() && stat.size <= max, 'expected regular file within replay budget');
  const bytes = readFileSync(path);
  assert.ok(bytes.length <= max, 'file grew beyond replay budget');
  if (file !== 'input.v' && !file.endsWith('.lean')) {
    total += bytes.length;
    assert.ok(total <= witnessLimit, 'schedule bundle exceeds 8 MiB');
  }
  hashes[file] = createHash('sha256').update(bytes).digest('hex');
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  save(file, text);
  return text;
}
function run(command, args, status = 0) {
  const r = spawnSync(command, args, {
    cwd,
    env: { ...process.env, LEAN_PATH: cwd },
    timeout: 180000,
    encoding: 'utf8',
  });
  if (r.error) throw r.error;
  const log = (r.stdout + r.stderr).replaceAll('\r\n', '\n').trim();
  assert.equal(r.status, status, log);
  return log;
}
function prove(name, goals = []) {
  const log = run('lean', ['-o', name + '.olean', name + '.lean']);
  assert.equal(log, goals.map((g) => "'" + g + "' does not depend on any axioms").join('\n'));
}
function reject(name, expected) {
  const log = run('lean', [name + '.lean'], 1);
  assert.ok(log.includes(expected), log);
}

function load() {
  const file = single
    ? resolve(input)
    : fileURLToPath(new URL('../../../docs/evidence/hdl/schedule/shuffle.v', import.meta.url));
  const out = single ? resolve(folder) : local('result');
  const text = stage(file, 'input.v');
  if (!single)
    run(process.execPath, [
      fileURLToPath(new URL('../../../scripts/hdl-optimize.mjs', import.meta.url)),
      file,
      out,
    ]);
  const json = (name) => parseUniqueJson(stage(join(out, name), name), witnessTokens);
  const fusion = json('fusion.json');
  const lowering = json('lowering.json');
  const plan = json('schedule.json');
  const output = stage(join(out, 'structural.v'), 'structural.v');
  const { original, pre, mid, names, readback, dead, post } = plan;
  assert.deepEqual(plan, { original, pre, mid, names, readback, dead, post });
  for (const list of [pre, mid, dead, post])
    assert.ok(
      Array.isArray(list) &&
        list.length <= scheduleLimit &&
        list.every((i) => Number.isSafeInteger(i) && i >= 0 && i < scheduleLimit),
    );
  const start = readVerilog(text.replace(/^\uFEFF/, '')).logic;
  const end = readVerilog(output).logic;
  checkScheduleBudget(start);
  checkScheduleBudget(end, true);
  assert.deepEqual(original, start);
  assert.deepEqual(readback, end);
  for (const stage of [fusion, lowering]) {
    const { source, target, witness } = stage;
    checkScheduleBudget(validateLogicIR(source));
    checkScheduleBudget(validateLogicIR(target), stage === lowering);
    assert.deepEqual(stage, {
      source,
      target,
      witness: witness.map((item) =>
        stage === fusion
          ? { removed: item.removed, kept: item.kept }
          : { id: item.id, wires: item.wires },
      ),
    });
  }
  const pass = {
    status: 'PASS',
    checked: 2 ** original.ports.filter((p) => p.direction === 'input').length,
  };
  for (const graph of [fusion.source, fusion.target, lowering.source, lowering.target, readback])
    assert.deepEqual(compareLogic(original, graph), pass);
  assert.deepEqual(json('comparison.json'), { fused: pass, lowered: pass, output: pass });
  return {
    plan,
    fusion,
    lowering,
    output,
    text,
    counts: {
      rows: pass.checked,
      swaps: [pre.length, mid.length, post.length],
      fused: fusion.witness.length,
      xor: lowering.witness.length,
      omitted: dead.length,
    },
  };
}

function negatives({ plan, fusion, lowering, output, text }) {
  const write = (name, value) => save(name + '.json', JSON.stringify(value));
  const restore = (name, value) => save(name + '.json', JSON.stringify(value, null, 2) + '\n');

  // The two extra moves cancel as a permutation. The first crosses a
  // read-after-write dependency. A checker of final order alone would pass.
  write('schedule', { ...plan, pre: [1, 1, ...plan.pre] });
  reject('VerifySchedule', 'replay pre original = some before\nis false');
  write('schedule', { ...plan, mid: [] });
  reject('VerifySchedule', 'replay mid after = some prepared\nis false');
  write('schedule', { ...plan, dead: [lowering.target.nodes.findIndex((n) => n.id === 'z')] });
  reject('VerifySchedule', 'silent roots dead = true\nis false');
  restore('schedule', plan);

  const broken = structuredClone(lowering);
  broken.target.nodes.find((n) => n.id === 'b_nand2').args[0] = 'C';
  write('lowering', broken);
  reject('VerifySchedule', 'expanded = lower prepared\nis false');
  restore('lowering', lowering);

  const miswired = output.replace('nand (z, x, B)', 'nand (z, A, B)');
  const readback = readVerilog(miswired).logic;
  const diff = compareLogic(plan.original, readback);
  assert.equal(diff.status, 'FAIL');
  assert.deepEqual(diff.counterexample.differentOutputs, ['Z']);
  save('structural.v', miswired);
  write('schedule', { ...plan, readback });
  reject('VerifySchedule', 'replay post expanded = some (emitted ++ dead)\nis false');
  restore('schedule', plan);

  save('structural.v', output + '// stale\n');
  reject('AuditSchedule', 'but is expected to have type\n  VerifySchedule.frozen =');
  save('structural.v', output);

  const proof = readFileSync(local('VerifySchedule.lean'), 'utf8');
  const fake = proof.replace(
    /theorem equivalent[^]*?(?=end VerifySchedule)/,
    'theorem equivalent : True := True.intro\n\n',
  );
  assert.notEqual(fake, proof);
  save('VerifySchedule.lean', fake);
  prove('VerifySchedule');
  reject('AuditSchedule', 'wrong target: VerifySchedule.equivalent');
  save('VerifySchedule.lean', proof);

  // Alter OR to AND in both HDL files and every intermediate graph. All
  // transformation rules still hold. Only the independent spec must fail.
  const bad = structuredClone({ plan, fusion, lowering });
  const source = text.replace('or (x, A, C)', 'and (x, A, C)');
  const result = output.replace('or (x, A, C)', 'and (x, A, C)');
  save('input.v', source);
  save('structural.v', result);
  bad.plan.original = readVerilog(source).logic;
  bad.plan.readback = readVerilog(result).logic;
  for (const item of [bad.fusion, bad.lowering])
    for (const graph of [item.source, item.target])
      graph.nodes.find((n) => n.id === 'x').op = 'and';
  write('schedule', bad.plan);
  write('fusion', bad.fusion);
  write('lowering', bad.lowering);
  assert.equal(compareLogic(bad.plan.original, bad.plan.readback).status, 'PASS');
  const mismatch = compareLogic(plan.original, bad.plan.readback);
  assert.equal(mismatch.status, 'FAIL');
  prove('VerifyFusion');
  prove('VerifySchedule');
  prove('AuditSchedule', rules);
  reject('Shuffle', 'expected false true true');
  return { miswired: diff.counterexample, sharedFault: mismatch.counterexample };
}

try {
  const version = run('lean', ['--version']);
  assert.match(version, /version 4\.8\.0,/);
  const bundle = load();
  for (const path of [
    '../Lowering.lean',
    '../GateDecoder.lean',
    '../fusion/Fusion.lean',
    '../fusion/VerifyFusion.lean',
    'Schedule.lean',
    'Topology.lean',
    'VerifySchedule.lean',
    'AuditSchedule.lean',
    ...(single ? [] : ['Shuffle.lean', 'AuditShuffle.lean']),
  ])
    stage(new URL(path, import.meta.url), basename(path));
  prove('Lowering', ['Lowering.fourNand', 'Lowering.expandCorrect', 'Lowering.lowerCorrect']);
  for (const name of [
    'GateDecoder',
    'Fusion',
    'VerifyFusion',
    'Schedule',
    'Topology',
    'VerifySchedule',
  ])
    prove(name);
  prove('AuditSchedule', rules);
  const report = { version, goals: rules, axioms: [], counts: bundle.counts, hashes };
  if (!single) {
    assert.deepEqual(bundle.counts, { rows: 8, swaps: [2, 2, 2], fused: 1, xor: 1, omitted: 1 });
    prove('Shuffle');
    prove('AuditShuffle', specification);
    report.goals = [...rules, ...specification];
    report.counterexamples = negatives(bundle);
  }
  console.log(JSON.stringify(report, null, 2));
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
