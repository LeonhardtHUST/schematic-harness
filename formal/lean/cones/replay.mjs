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

const cli = fileURLToPath(new URL('../../../scripts/hdl-sequential.mjs', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'lean-cones-'));
const path = (name) => join(dir, name);
const read = (name) => readFileSync(path(name), 'utf8');
const write = (name, data) => writeFileSync(path(name), data);
const hashes = {};
function archive(source, name) {
  copyFileSync(source, path(name));
  hashes[name] = createHash('sha256').update(read(name)).digest('hex');
}
const goals = [
  'Cones.pruneSound',
  'Cones.rowsSound',
  'Cones.pairSound',
  'Cones.assemble',
  'Wide.dimensions',
  'Wide.allDrivers',
  'Wide.allOutputs',
  'Wide.equivalent',
  'Wide.stepEq',
  'Wide.traces',
  'AuditCones.binding',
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
    '../GateDecoder.lean',
    '../sequential/Sequential.lean',
    'Cones.lean',
    'Wide.lean',
    'Refinement.lean',
    'AuditCones.lean',
  ])
    archive(new URL(name, import.meta.url), basename(name));
  const version = run('lean', ['--version']);
  assert.match(version, /version 4\.8\.0,/);
  archive(new URL('../../../docs/evidence/hdl/state-vector/wide.sv', import.meta.url), 'wide.sv');
  const result = parseUniqueJson(
    run(process.execPath, [cli, 'wide.sv', 'out', '--vector', '--lower-xor']),
  );
  for (const name of [
    'sequential.json',
    'emitted.sv',
    'readback.json',
    'comparison.json',
    'lowering.json',
  ])
    archive(path('out/' + name), name);
  const parse = (sv) => readSequential(sv, { vector: true }).ir;
  const data = (name) => parseUniqueJson(read(name + '.json'));
  const src = data('sequential'),
    dst = data('readback'),
    witness = data('lowering');
  assert.deepEqual(src, parse(read('wide.sv')));
  assert.deepEqual(dst, parse(read('emitted.sv')));
  assert.deepEqual(src.core.logic, witness.source);
  assert.equal(witness.witness.length, 8);
  const lowered = { ...src, core: { ...src.core, logic: witness.target } };
  assert.equal(emitSequential(lowered), read('emitted.sv'));
  assert.equal(src.core.logic.nodes.length, 72);
  assert.equal(dst.core.logic.nodes.length, 96);
  assert.deepEqual(result, data('comparison'));
  assert.deepEqual(result.roundTrip, compareSequentialVectors(src, dst));
  assert.deepEqual(result.lowering, compareSequentialVectors(src, lowered));
  for (const check of [result.roundTrip, result.lowering]) {
    assert.equal(check.status, 'PASS');
    assert.equal(check.method, 'output-cones');
    assert.equal(check.completed, 32);
    assert.equal(check.checked, 176);
  }
  assert.equal(
    compile('Lowering'),
    axioms(['Lowering.fourNand', 'Lowering.expandCorrect', 'Lowering.lowerCorrect']),
  );
  for (const module of ['GateDecoder', 'Sequential', 'Cones', 'Wide', 'Refinement'])
    assert.equal(compile(module), '');
  assert.equal(run('lean', ['AuditCones.lean']), axioms(goals));

  const emitted = read('emitted.sv');
  write('emitted.sv', emitted + '// stale\n');
  assert.match(run('lean', ['AuditCones.lean'], 1), /but is expected to have type\n  frozen =/);
  write('emitted.sv', emitted);

  // Keep the total register count and all 32 drivers, but claim an external
  // output twice instead of including one D driver in the obligation.
  const missing = structuredClone(dst);
  missing.core.registers[0].next = 'mix_0';
  write('readback.json', JSON.stringify(missing));
  assert.match(run('lean', ['AuditCones.lean'], 1), /wide: interface mismatch/);

  // Wrong next state, identical observation function. The two independent
  // theorem checks should reject just the D cone, even for complete HDL.
  const bad = emitted.replace('en & stage[4]', 'en & data[0]');
  assert.notEqual(bad, emitted);
  const mutant = parse(bad);
  write('emitted.sv', bad);
  write('readback.json', JSON.stringify(mutant));
  const trace = {
    initial: { q: '00000000', stage: '00000000' },
    events: [1, 0].map((rst) => ({ event: 'edge', inputs: { data: '00000000', rst, en: 1 } })),
  };
  const fault = compareSequentialVectors(src, mutant, trace);
  assert.equal(fault.status, 'FAIL');
  assert.deepEqual(fault.differentBits, ['q[15]']);
  assert.equal(fault.trace.index, 1);
  assert.deepEqual(
    fault.trace.differences.map((d) => d.signal),
    ['q[15]', 'q[15]', 'mix[0]'],
  );
  const failed = run('lean', ['Wide.lean'], 1);
  assert.match(failed, /decide.*proved that the proposition/);
  assert.match(failed, /check 25 src.fst dst.fst src.snd.fst dst.snd.fst/);
  assert.equal((failed.match(/is false/g) ?? []).length, 1);
  for (const name of ['emitted.sv', 'readback.json']) copyFileSync(path('out/' + name), path(name));
  const proof = read('Refinement.lean');
  const fake = proof.replace(
    /theorem traces [^]*?(?=end Wide)/,
    'theorem traces : True := True.intro\n\n',
  );
  assert.notEqual(fake, proof);
  write('Refinement.lean', fake);
  assert.equal(compile('Refinement'), '');
  assert.match(run('lean', ['AuditCones.lean'], 1), /wrong target: Wide.traces/);

  console.log(JSON.stringify({ version, goals, axioms: [], cuts: result, fault, hashes }, null, 2));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
