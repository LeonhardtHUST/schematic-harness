import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { importVerilog } from '../../packages/hdl/import.js';
import { atInterface } from '../../packages/hdl/interface.js';
import { createOperations } from '../../packages/protocol/operations.js';
import { candidate } from '../../packages/hdl/proof.js';
import { planCones, proveCones, replayCones } from '../../packages/hdl/proof-cones.js';
import { readVector } from '../../packages/hdl/read-vector.js';
import { readHierarchy } from '../../packages/hdl/read-hierarchy.js';
import { readSequentialHierarchy } from '../../packages/hdl/sequential-hierarchy.js';
import { readSequential } from '../../packages/hdl/sequential.js';

const dir = new URL('../../docs/evidence/hdl/scaled/', import.meta.url);
const text = (name) => readFileSync(new URL(name, dir), 'utf8');
const source = text('neighbors.v');
const methods = {
  scalar: (s) => candidate(s),
  vector: (s) => readVector(s),
  hierarchy: (s) => readHierarchy(s, { top: 'm' }),
  singleClock: (s) => readSequential(s),
  packedClock: (s) => readSequential(s, { vector: true }),
  composition: (s) => readSequentialHierarchy(s, { top: 'm' }),
};
const scalar = 'module m(input A, B, output Y); assign Y = A ^ B; endmodule';
const vector = 'module m(input [1:0] A, B, output [1:0] Y); assign Y = A ^ B; endmodule';
const seq =
  "module m(input logic clk, rst, d, output logic q); always_ff @(posedge clk) if (rst) q <= 1'b0; else q <= d; endmodule";
const packed =
  "module m(input logic clk, rst, input logic [1:0] d, output logic [1:0] q); always_ff @(posedge clk) if (rst) q <= '0; else q <= d; endmodule";

const pipeline = text('../composition/pipeline.sv').replace('module pipeline', 'module m');

test('the same source has an explicit acceptance set at the six proof front ends', () => {
  for (const [s, allowed] of [
    [scalar, ['scalar', 'vector', 'hierarchy']],
    ['\uFEFF' + scalar, ['scalar']],
    [scalar.replace('A ^ B', 'A ? A : B'), ['scalar']],
    [vector, ['vector', 'hierarchy']],
    [
      vector.replace('m(', 'm #(parameter integer W = 2) (').replaceAll('1:0', 'W-1:0'),
      ['hierarchy'],
    ],
    [seq, ['singleClock', 'packedClock']],
    [pipeline, ['composition']],
    [packed, ['packedClock']],
    [packed.replace('posedge', 'negedge'), ['packedClock']],
    [scalar + '/* translate_off */', []],
  ])
    for (const [key, parse] of Object.entries(methods)) {
      if (allowed.includes(key)) assert.doesNotThrow(() => parse(s), key + ' ' + s);
      else assert.throws(() => parse(s), key + ' ' + s);
    }
});

test('identifier, width and source budgets are checked on both sides of each boundary', () => {
  for (const [key, parse] of Object.entries(methods)) {
    const sequential = key.endsWith('Clock');
    const n = key === 'scalar' ? 256 : 128;
    const id = (length) =>
      key === 'composition'
        ? pipeline.replaceAll('data', 'd'.repeat(length))
        : sequential
          ? seq.replaceAll(' d', ' ' + 'd'.repeat(length))
          : scalar.replaceAll('A', 'A'.repeat(length));
    assert.doesNotThrow(() => parse(id(n)), key);
    assert.throws(() => parse(id(n + 1)), /identifier|256|128|name/i, key);
    const valid = key === 'composition' ? pipeline : sequential ? seq : scalar;
    assert.doesNotThrow(() => parse(valid.padEnd(1_048_576)), key);
    assert.throws(() => parse(valid.padEnd(1_048_577)), /too long|1 MiB/, key);
    if (!['scalar', 'singleClock'].includes(key)) {
      const bus = (width) =>
        key === 'composition'
          ? pipeline.replace('W = 2', 'W = ' + width)
          : (sequential ? packed : vector).replaceAll('1:0', width - 1 + ':0');
      assert.doesNotThrow(() => parse(bus(256)), key);
      assert.throws(() => parse(bus(257)), /256/, key);
    }
  }
  const nonASCII = '/*' + '汉'.repeat(350000) + '*/' + scalar;
  assert.throws(() => candidate(nonASCII), /1 MiB/);
  assert.doesNotThrow(() => readHierarchy(nonASCII, { top: 'm' }));
});

test('cone planning preserves both sides of a changed support, shared drivers and port identity', () => {
  const data = candidate(source, undefined, text('reverse.v'));
  const rows = planCones(data);
  assert.equal(rows.length, 25);
  assert.deepEqual(rows[0], { name: 'Y0', support: ['X0', 'X1'] });
  assert.equal(rows.at(-1).reason, 'SUPPORT_LIMIT');
  assert.equal(rows.at(-1).support.length, 24);
  assert.equal(planCones(candidate(source, undefined, text('swapped.v'))).at(-1).reason, undefined);
  const stale = JSON.parse(data['candidate.json']).diagram;
  stale.nodes.find((g) => g.id === stale.ports.find((p) => p.name === 'Y0').source).args[0] = 'X8';
  assert.deepEqual(planCones(candidate(source, stale), ['Y0']), [
    { name: 'Y0', support: ['X0', 'X1', 'X8'] },
  ]);
  const pair = 'module m(input A, B, output X, Y); assign X=A & B; assign Y=X; endmodule';
  assert.deepEqual(
    planCones(candidate(pair)),
    ['X', 'Y'].map((name) => ({ name, support: ['A', 'B'] })),
  );
  for (const invalid of [[], ['X0'], ['Y0', 'Y0'], 'Y0', ['Y0', 'unknown']])
    assert.throws(() => planCones(data, invalid), /output names/);
});

test('the scaled report binds the saved sources, scopes and trusted Lean modules', () => {
  const report = JSON.parse(text('report.json'));
  const hash = (value) => createHash('sha256').update(value).digest('hex');
  assert.deepEqual(report.axioms, []);
  assert.equal(report.goals.length, 15);
  assert.equal(report.goals.at(-1), 'ConeCircuit.complete');
  assert.deepEqual(report.rejected, [
    'stale bytes',
    'missing input in support',
    'incomplete coverage',
    'wrong gate with colliding names',
  ]);
  for (const [file, digest] of Object.entries(report.modules)) {
    const folder = file.startsWith('Cone') ? 'scaled' : 'frontend';
    assert.equal(
      hash(readFileSync(new URL('../../formal/lean/' + folder + '/' + file, import.meta.url))),
      digest,
    );
  }
  for (const check of report.cases) {
    const data = candidate(
      text(check.file),
      undefined,
      check.reference ? text(check.reference) : undefined,
    );
    for (const [name, contents] of Object.entries(data))
      assert.equal(hash(contents), check.hashes[name]);
    const plan = planCones(data, check.selected);
    const logic = JSON.parse(data['candidate.json']).actual.logic;
    assert.equal(logic.nodes.length, check.gates);
    assert.equal(logic.ports.filter((p) => p.direction === 'input').length, check.inputs);
    const proven = plan.filter((p) => !p.reason);
    assert.equal(check.proved, proven.length);
    assert.equal(check.hashes['cones.json'], hash(JSON.stringify(proven)));
    assert.deepEqual(
      check.skipped,
      plan.filter((p) => p.reason),
    );
    assert.equal(check.complete, proven.length === planCones(data).length);
  }
});

test('an explicitly selected replay rejects altered byte, scope or support metadata before invoking Lean', async () => {
  const proof = JSON.parse(text('partial.proof.json'));
  assert.equal(proof.complete, false);
  assert.equal(proof.outputs.at(-1).reason, 'SUPPORT_LIMIT');
  const options = { outputs: ['Y11'], lean: 'must-not-run' };
  for (const mutate of [
    (p) => {
      p.source += ' ';
    },
    (p) => {
      p.complete = true;
    },
    (p) => {
      p.goals.push('ConeCircuit.complete');
    },
    (p) => {
      p.outputs[0].support.pop();
    },
    (p) => {
      p.outputs.at(-1).status = 'PROVED';
    },
    (p) => {
      p.hashes['cones.json'] = 'changed';
    },
    (p) => {
      p.axioms = ['sorryAx'];
    },
  ]) {
    const other = structuredClone(proof);
    mutate(other);
    await assert.rejects(replayCones(other, options), /binding/);
  }
  const files = candidate(source);
  await assert.rejects(proveCones({ ...files, 'reference.v': source }, options), /binding/);
});

test('a plan that reaches its total support budget can still select the last shared output', () => {
  const inputs = Array.from({ length: 16 }, (_, i) => 'A'.repeat(228) + i);
  const outputs = Array.from({ length: 300 }, (_, i) => 'Z' + i);
  const source =
    'module fanout(input ' +
    inputs.join(',') +
    ',output ' +
    outputs.join(',') +
    ');' +
    'wire shared = ' +
    inputs.join(' ^ ') +
    ';' +
    outputs.map((name) => 'assign ' + name + '=shared;').join('') +
    'endmodule';
  const files = candidate(source);
  const plan = planCones(files);
  assert.equal(plan[0].support.length, 16);
  assert.equal(plan.at(-1).reason, 'PLAN_LIMIT');
  assert.deepEqual(planCones(files, ['Z299']), [{ name: 'Z299', support: inputs.sort() }]);
});

test('a failed Lean stage preserves planning failures without reporting a proved output', async () => {
  const data = candidate(source, undefined, text('reverse.v'));
  const result = await proveCones(data, { lean: process.execPath });
  assert.equal(result.status, 'UNKNOWN');
  assert.equal(result.reason, 'CHECK_FAILED');
  assert.equal(result.certificate, undefined);
  assert.ok(result.outputs.every((p) => p.status === 'UNKNOWN'));
  assert.equal(result.outputs.at(-1).reason, 'SUPPORT_LIMIT');
  assert.equal(result.outputs[0].reason, 'CHECK_FAILED');
});

test('the workbench summary matches fresh gate extraction and the exported namespace', async () => {
  const { ir, contract } = importVerilog(source, 'gates');
  const receipts = JSON.parse(text('workbench.json'));
  assert.deepEqual(
    receipts.map((r) => r.status),
    ['PARTIAL', 'PROVED'],
  );
  const hash = (value) => createHash('sha256').update(value).digest('hex');
  for (const record of receipts) {
    const reference = text(record.file);
    const { data } = await createOperations({}).operate({
      action: 'verilog',
      ir,
      options: { style: 'structural', contract, verify: { reference } },
    });
    const files = candidate(data.source, atInterface(data), reference);
    const selected = planCones(files).filter((p) => !p.reason);
    assert.equal(record.proved, selected.length);
    assert.equal(record.readback, data.verification.readback.status);
    assert.equal(record.comparison, data.verification.comparison.status);
    assert.equal(record.selection, hash(JSON.stringify(selected)));
    assert.equal(record.source, hash(data.source));
    assert.equal(record.reference, hash(reference));
  }
});
