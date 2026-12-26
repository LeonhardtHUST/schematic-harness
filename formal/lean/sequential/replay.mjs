// Replay the checked-in pipeline, not arbitrary proofs or simulator inputs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseUniqueJson } from '../../../packages/core/json-text.js';
import { verifyCount3 } from './count3.mjs';
import { emitSequential, readSequential } from '../../../packages/hdl/sequential.js';
import { compareSequentialCuts } from '../../../packages/equivalence/sequential.js';
import { runTrace } from '../../../packages/logic/sequential.js';

const evidence = new URL('../../../docs/evidence/hdl/sequential/', import.meta.url);
const cli = fileURLToPath(new URL('../../../scripts/hdl-sequential.mjs', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'lean-sequential-'));
const path = (name) => join(dir, name);
const read = (name) => readFileSync(path(name), 'utf8');
const write = (name, data) => writeFileSync(path(name), data);
const digest = (name) => createHash('sha256').update(read(name)).digest('hex');
const hashes = {};
const goals = [
  'Sequential.traceEq',
  'Sequential.sampleEq',
  'Sequential.lowerTrace',
  'Check.matchesRule',
  'Pipeline.linked',
  'Pipeline.lowered',
  'Pipeline.steps',
  'Pipeline.traces',
  'AuditPipeline.binding',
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
    'Sequential.lean',
    '../GateDecoder.lean',
    '../VerifyLowering.lean',
    'Pipeline.lean',
    'Audit.lean',
  ]) {
    copyFileSync(new URL(name, import.meta.url), path(basename(name)));
    hashes[basename(name)] = digest(basename(name));
  }
  const version = run('lean', ['--version']);
  assert.match(version, /version 4\.8\.0,/);
  copyFileSync(new URL('pipeline.sv', evidence), path('source.sv'));
  copyFileSync(new URL('events.json', evidence), path('events.json'));
  const result = JSON.parse(
    run(process.execPath, [cli, 'source.sv', 'out', '--lower-xor', '--trace', 'events.json']),
  );
  for (const name of [
    'sequential.json',
    'emitted.sv',
    'lowering.json',
    'readback.json',
    'samples.json',
    'comparison.json',
  ])
    copyFileSync(path('out/' + name), path(name === 'lowering.json' ? 'witness.json' : name));
  const data = (name) => parseUniqueJson(read(name + '.json'));
  const src = data('sequential'),
    dst = data('readback'),
    witness = data('witness');
  assert.deepEqual(src, readSequential(read('source.sv')).ir);
  assert.deepEqual(dst, readSequential(read('emitted.sv')).ir);
  assert.deepEqual(src.logic, witness.source);
  assert.equal(witness.witness.length, 1);
  const expected = emitSequential({ ...src, logic: witness.target });
  assert.equal(read('emitted.sv'), expected, 'CLI did not emit the witnessed target');
  assert.notEqual(emitSequential(src), expected, 'unmodified source must not pass as the rewrite');
  assert.equal(dst.logic.nodes.filter((n) => n.op === 'nand').length, 4);
  assert.equal(
    dst.logic.nodes.some((n) => n.op === 'xor'),
    false,
  );
  assert.deepEqual(result, data('comparison'));
  assert.deepEqual(result.roundTrip, compareSequentialCuts(src, dst));
  assert.deepEqual(result.lowering, compareSequentialCuts(src, { ...src, logic: witness.target }));
  for (const check of [result.roundTrip, result.lowering]) {
    assert.equal(check.status, 'PASS');
    assert.equal(check.checked, 16);
  }
  assert.deepEqual(data('samples'), runTrace(src, data('events')));
  assert.deepEqual(data('samples'), runTrace(dst, data('events')));
  for (const name of [
    'source.sv',
    'sequential.json',
    'emitted.sv',
    'readback.json',
    'witness.json',
    'events.json',
    'samples.json',
    'comparison.json',
  ])
    hashes[name] = digest(name);
  assert.equal(
    compile('Lowering'),
    axioms(['Lowering.fourNand', 'Lowering.expandCorrect', 'Lowering.lowerCorrect']),
  );
  assert.equal(compile('GateDecoder'), '');
  assert.equal(compile('VerifyLowering'), axioms(['Check.matchesRule', 'Check.preserves']));
  assert.equal(compile('Sequential'), '');
  assert.equal(compile('Pipeline'), '');
  assert.equal(run('lean', ['Audit.lean']), axioms(goals));

  // A source-only change must invalidate a cached object, even when gates agree.
  const original = read('source.sv');
  write('source.sv', original + '// stale\n');
  assert.match(run('lean', ['Audit.lean'], 1), /but is expected to have type\n  frozen =/);
  write('source.sv', original);
  const emitted = read('emitted.sv');
  function mutate(from, to) {
    const changed = emitted.replace(from, to);
    assert.notEqual(changed, emitted);
    write('emitted.sv', changed);
    const bad = readSequential(changed).ir;
    write('readback.json', JSON.stringify(bad));
    return compareSequentialCuts(src, bad);
  }
  const failure = mutate('b <= _seq1;', 'b <= _seq0;');
  assert.equal(failure.status, 'FAIL');
  assert.deepEqual(failure.counterexample.differentOutputs, [failure.stateDrivers.b]);
  const faults = run('lean', ['Pipeline.lean'], 1);
  assert.equal(
    (faults.match(/tactic 'decide' proved that the proposition\n  impl src /g) ?? []).length,
    8,
    faults,
  );
  assert.equal((faults.match(/\nis false/g) ?? []).length, 8);
  assert.equal(mutate(' or negedge rst_n', '').reason, 'CONTROL_MISMATCH');
  assert.match(run('lean', ['Pipeline.lean'], 1), /pipeline: control mismatch/);
  copyFileSync(path('out/emitted.sv'), path('emitted.sv'));
  copyFileSync(path('out/readback.json'), path('readback.json'));

  // A vacuous statement compiles but fails the independent type audit.
  const proof = read('Pipeline.lean');
  const fake = proof.replace(
    /theorem traces [^]*?(?=end Pipeline)/,
    'theorem traces : True := True.intro\n\n',
  );
  assert.notEqual(proof, fake);
  write('Pipeline.lean', fake);
  assert.equal(compile('Pipeline'), '');
  assert.match(run('lean', ['Audit.lean'], 1), /wrong target: Pipeline.traces/);
  const count3 = verifyCount3({ compile, run, write, read, path, axioms, cli, hashes, evidence });
  console.log(
    JSON.stringify(
      {
        version,
        goals,
        axioms: [],
        count3,
        cuts: result,
        incorrectSteps: 8,
        counterexample: failure.counterexample,
        hashes,
      },
      null,
      2,
    ),
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
