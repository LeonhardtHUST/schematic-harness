import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseUniqueJson } from '../../../packages/core/json-text.js';
import { emitSequential, readSequential } from '../../../packages/hdl/sequential.js';
import { compareSequentialVectors } from '../../../packages/equivalence/sequential-vector.js';
import { runVectorTrace } from '../../../packages/logic/sequential-vector.js';

const evidence = new URL('../../../docs/evidence/hdl/state-vector/', import.meta.url);
const cli = fileURLToPath(new URL('../../../scripts/hdl-sequential.mjs', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'lean-state-vector-'));
const path = (name) => join(dir, name);
const read = (name) => readFileSync(path(name), 'utf8');
const write = (name, data) => writeFileSync(path(name), data);
const hashes = {};
function archive(source, name) {
  copyFileSync(source, path(name));
  hashes[name] = createHash('sha256').update(read(name)).digest('hex');
}
const goals = [
  'Check.matchesRule',
  'Lanes.lane',
  'Lanes.emittedLane',
  'Lanes.linked',
  'Lanes.lowered',
  'Lanes.sourceLayout',
  'Lanes.emittedLayout',
  'Lanes.steps',
  'Lanes.traces',
  'AuditLanes.binding',
];
function run(cmd, args, status = 0) {
  const result = spawnSync(cmd, args, {
    cwd: dir,
    env: { ...process.env, LEAN_PATH: dir },
    timeout: 180000,
    encoding: 'utf8',
  });
  if (result.error) throw result.error;
  const log = (result.stdout + result.stderr).replaceAll('\r\n', '\n').trim();
  assert.equal(result.status, status, log);
  return log;
}
const compile = (name) => run('lean', ['-o', name + '.olean', name + '.lean']);
const axioms = (names) => names.map((g) => "'" + g + "' does not depend on any axioms").join('\n');

try {
  for (const name of [
    '../lean-toolchain',
    '../Lowering.lean',
    '../sequential/Sequential.lean',
    '../GateDecoder.lean',
    '../VerifyLowering.lean',
    'Lanes.lean',
    'AuditLanes.lean',
  ])
    archive(new URL(name, import.meta.url), basename(name));
  const version = run('lean', ['--version']);
  assert.match(version, /version 4\.8\.0,/);
  for (const name of ['lanes.sv', 'events.json']) archive(new URL(name, evidence), name);
  const result = JSON.parse(
    run(process.execPath, [
      cli,
      'lanes.sv',
      'out',
      '--vector',
      '--lower-xor',
      '--trace',
      'events.json',
    ]),
  );
  for (const name of [
    'sequential.json',
    'emitted.sv',
    'lowering.json',
    'readback.json',
    'samples.json',
    'comparison.json',
  ])
    archive(path('out/' + name), name === 'lowering.json' ? 'witness.json' : name);
  const data = (name) => parseUniqueJson(read(name + '.json'));
  const src = data('sequential'),
    dst = data('readback'),
    trace = data('events'),
    witness = data('witness');
  const decode = (text) => readSequential(text, { vector: true }).ir;
  assert.deepEqual(src, decode(read('lanes.sv')));
  assert.deepEqual(dst, decode(read('emitted.sv')));
  assert.deepEqual(src.core.logic, witness.source);
  assert.equal(witness.witness.length, 2);
  const lowered = { ...src, core: { ...src.core, logic: witness.target } };
  assert.equal(emitSequential(lowered), read('emitted.sv'));
  assert.equal(dst.core.logic.nodes.filter((n) => n.op === 'nand').length, 8);
  assert.equal(dst.core.logic.nodes.filter((n) => n.op === 'xor').length, 0);
  assert.deepEqual(result, data('comparison'));
  assert.deepEqual(result.roundTrip, compareSequentialVectors(src, dst));
  assert.deepEqual(result.lowering, compareSequentialVectors(src, lowered));
  for (const check of [result.roundTrip, result.lowering]) {
    assert.equal(check.status, 'PASS');
    assert.equal(check.checked, 128);
  }
  assert.deepEqual(runVectorTrace(src, trace), data('samples'));
  assert.deepEqual(runVectorTrace(dst, trace), data('samples'));
  assert.equal(
    compile('Lowering'),
    axioms(['Lowering.fourNand', 'Lowering.expandCorrect', 'Lowering.lowerCorrect']),
  );
  assert.equal(compile('GateDecoder'), '');
  assert.equal(compile('Sequential'), '');
  assert.equal(compile('VerifyLowering'), axioms(['Check.matchesRule', 'Check.preserves']));
  assert.equal(compile('Lanes'), '');
  assert.equal(run('lean', ['AuditLanes.lean']), axioms(goals));

  const original = read('lanes.sv');
  write('lanes.sv', original + '// stale\n');
  assert.match(run('lean', ['AuditLanes.lean'], 1), /but is expected to have type\n  frozen =/);
  write('lanes.sv', original);

  // Rebind the emitted high lane of stage B to the wrong nonblocking driver.
  const changed = read('emitted.sv').replace('en & a[2]', 'en & d[4]');
  assert.notEqual(changed, read('emitted.sv'));
  const mutant = decode(changed);
  write('emitted.sv', changed);
  write('readback.json', JSON.stringify(mutant));
  const fault = compareSequentialVectors(src, mutant, trace);
  assert.equal(fault.status, 'FAIL');
  assert.deepEqual(fault.differentBits, ['b[6]']);
  assert.equal(fault.trace.index, 2);
  assert.deepEqual(
    fault.trace.differences.map((d) => d.signal),
    ['b[6]', 'last[6]', 'mix[9]'],
  );
  const errors = run('lean', ['Lanes.lean'], 1);
  assert.match(errors, /impl dst q .* = circuit loweredMix q/);
  assert.doesNotMatch(errors, /impl src q .* = circuit Bool.xor q/);
  copyFileSync(path('out/emitted.sv'), path('emitted.sv'));

  const reversed = structuredClone(dst);
  reversed.state[0].bits.reverse();
  write('readback.json', JSON.stringify(reversed));
  assert.match(run('lean', ['AuditLanes.lean'], 1), /lanes: bit order mismatch/);
  copyFileSync(path('out/readback.json'), path('readback.json'));
  const proof = read('Lanes.lean');
  const fake = proof.replace(
    /theorem emittedLane [^]*?(?=end Lanes)/,
    'theorem emittedLane : True := True.intro\n\n',
  );
  assert.notEqual(fake, proof);
  write('Lanes.lean', fake);
  assert.equal(compile('Lanes'), '');
  assert.match(run('lean', ['AuditLanes.lean'], 1), /wrong target: Lanes.emittedLane/);

  console.log(JSON.stringify({ version, goals, axioms: [], cuts: result, fault, hashes }, null, 2));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
