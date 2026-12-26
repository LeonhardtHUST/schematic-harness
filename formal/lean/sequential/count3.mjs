import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync } from 'node:fs';
import { parseUniqueJson } from '../../../packages/core/json-text.js';
import { compareSequentialCuts } from '../../../packages/equivalence/sequential.js';
import { emitSequential, readSequential } from '../../../packages/hdl/sequential.js';

export function verifyCount3({ compile, run, write, read, path, axioms, cli, hashes, evidence }) {
  const goals = ['Count3.traceRefines', 'Count3.steps', 'Count3.traces', 'AuditCount3.binding'];
  for (const name of ['Count3.lean', 'AuditCount3.lean'])
    copyFileSync(new URL(name, import.meta.url), path(name));
  copyFileSync(new URL('counter.sv', evidence), path('counter.sv'));
  const data = (name) => parseUniqueJson(read('count3/' + name + '.json'));
  const cuts = parseUniqueJson(run(process.execPath, [cli, 'counter.sv', 'count3']));
  const src = data('sequential'),
    dst = data('readback');
  assert.deepEqual(src, readSequential(read('counter.sv')).ir);
  assert.equal(read('count3/emitted.sv'), emitSequential(src));
  assert.deepEqual(dst, readSequential(read('count3/emitted.sv')).ir);
  assert.deepEqual(cuts, data('comparison'));
  assert.deepEqual(cuts, { roundTrip: compareSequentialCuts(src, dst) });
  assert.equal(cuts.roundTrip.status, 'PASS');
  assert.equal(cuts.roundTrip.checked, 16);
  const outputs = ['sequential.json', 'emitted.sv', 'readback.json', 'comparison.json'];
  for (const file of [
    'counter.sv',
    'Count3.lean',
    'AuditCount3.lean',
    ...outputs.map((f) => 'count3/' + f),
  ])
    hashes[file] = createHash('sha256').update(read(file)).digest('hex');
  assert.equal(compile('Count3'), '');
  assert.equal(run('lean', ['AuditCount3.lean']), axioms(goals));

  // Regenerate both sides from a faulty high-bit carry. The complete
  // round trip still passes. Only the arithmetic requirement rejects it.
  const original = read('counter.sv');
  const changed = original.replace('q2 ^ c2', 'q2 ^ c1');
  assert.notEqual(original, changed);
  write('counter.sv', changed);
  const mutant = parseUniqueJson(run(process.execPath, [cli, 'counter.sv', 'bad-count3']));
  assert.equal(mutant.roundTrip.status, 'PASS');
  const saved = outputs.map((name) => read('count3/' + name));
  for (const file of outputs) copyFileSync(path('bad-count3/' + file), path('count3/' + file));
  const failure = compareSequentialCuts(src, data('sequential'));
  assert.equal(failure.status, 'FAIL');
  assert.deepEqual(failure.counterexample.differentOutputs, [
    failure.stateDrivers[src.registers[2].name],
  ]);
  assert.match(run('lean', ['AuditCount3.lean'], 1), /but is expected to have type\n  frozen =/);
  const faults = run('lean', ['Count3.lean'], 1);
  const steps = [
    ...faults.matchAll(
      /tactic 'decide' proved that the proposition\n  Prod.map unsigned id \(impl src \((true, false, (?:false|true))\) \(false, true\)\)/g,
    ),
  ];
  assert.deepEqual(
    steps.map((m) => m[1]),
    ['true, false, false', 'true, false, true'],
  );
  assert.equal((faults.match(/\nis false/g) ?? []).length, 2);
  write('counter.sv', original);
  outputs.forEach((name, i) => write('count3/' + name, saved[i]));

  const wrongClock = original.replace('negedge clk', 'posedge clk');
  write('counter.sv', wrongClock);
  write('count3/sequential.json', JSON.stringify(readSequential(wrongClock).ir));
  assert.match(run('lean', ['Count3.lean'], 1), /count3: control or interface mismatch/);
  write('counter.sv', original);
  write('count3/sequential.json', saved[0]);
  return {
    goals,
    axioms: [],
    cuts,
    incorrectSteps: steps.length,
    counterexample: failure.counterexample,
  };
}
