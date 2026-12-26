import Ajv from 'ajv/dist/2020.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareSequentialCuts } from '../../packages/equivalence/sequential.js';
import { emitSequential, readSequential } from '../../packages/hdl/sequential.js';
import { validateSequentialIR } from '../../packages/logic/sequential.js';

const file = (name) => fileURLToPath(new URL('../../' + name, import.meta.url));
const fixture = file('docs/evidence/hdl/sequential/pipeline.sv');
const example = readFileSync(fixture, 'utf8');
const cli = file('scripts/hdl-sequential.mjs');
const trace = file('docs/evidence/hdl/sequential/events.json');

test('positional instantiation survives interleaved data, controls and outputs', () => {
  const dff = readSequential(
    "module ff(input logic d, output logic q, input logic clk, rst); always_ff @(posedge clk) if (rst) q <= 1'b0; else q <= d; endmodule",
  ).ir;
  assert.deepEqual(dff.portOrder, ['d', 'q', 'clk', 'rst']);
  const emitted = emitSequential(dff);
  assert.match(emitted, /ff\(input logic d, output logic q, input logic clk, input logic rst\)/);
  const other = readSequential(emitted).ir;
  assert.equal(compareSequentialCuts(dff, other).status, 'PASS');
  other.portOrder.reverse();
  assert.equal(compareSequentialCuts(dff, other).reason, 'PORT_ORDER_MISMATCH');
  other.portOrder[0] = other.portOrder[1];
  assert.throws(() => validateSequentialIR(other), { code: 'INVALID_PORT_ORDER' });
});

test('state, reset, sampling, driver and fanout mismatches are distinct', () => {
  const { ir } = readSequential(example);
  const other = structuredClone(ir);
  other.registers.reverse();
  other.logic.nodes.reverse();
  assert.equal(compareSequentialCuts(ir, other).status, 'PASS');
  other.registers[0].reset = 0;
  assert.equal(compareSequentialCuts(ir, other).reason, 'STATE_MISMATCH');
  const diff = (text) => compareSequentialCuts(ir, readSequential(text).ir);
  assert.equal(diff(example.replace('posedge clk', 'negedge clk')).reason, 'CONTROL_MISMATCH');
  const d = diff(example.replace('b <= db', 'b <= da'));
  assert.equal(d.status, 'FAIL');
  assert.deepEqual(d.counterexample.differentOutputs, [d.stateDrivers.b]);
  assert.deepEqual(
    diff(example.replace('odd = a ^ b', 'odd = a | b')).counterexample.differentOutputs,
    ['odd'],
  );
});

function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'seq-cli-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
test('CLI reads back actual output, normalizes JSON and archives only evaluated artifacts', (t) => {
  const dir = temp(t);
  const out = join(dir, 'circuit');
  const run = (...args) =>
    JSON.parse(
      execFileSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8', stdio: 'pipe' }),
    );
  const result = run(fixture, out, '--trace', trace, '--lower-xor');
  const read = (name) => readFileSync(join(out, name), 'utf8');
  const json = (name) => JSON.parse(read(name + '.json'));
  assert.deepEqual(result, json('comparison'));
  assert.equal(result.roundTrip.checked, 16);
  assert.equal(result.lowering.status, 'PASS');
  assert.deepEqual(
    json('samples').map((r) => [r.outputs.first, r.outputs.last, r.outputs.odd]),
    [
      [0, 1, 1],
      [1, 0, 1],
      [1, 0, 1],
      [1, 1, 0],
      [0, 1, 1],
    ],
  );
  const original = json('sequential');
  assert.deepEqual(original, readSequential(example).ir);
  assert.deepEqual(json('readback'), readSequential(read('emitted.sv')).ir);
  assert.equal(read('emitted.sv'), emitSequential({ ...original, logic: json('lowering').target }));
  assert.throws(() => run(fixture, out), /EEXIST/);
  assert.equal(run(join(out, 'sequential.json'), 'new').roundTrip.status, 'PASS');
  assert.equal(existsSync(join(dir, 'new', 'samples.json')), false);
  const bad = join(dir, 'bad.json');
  writeFileSync(bad, '{"initial":{},"initial":{},"events":[]}');
  assert.throws(() => run(fixture, 'rejected', '--trace', bad), /Invalid or oversized JSON/);
  assert.equal(existsSync(join(dir, 'rejected')), false);
});

test('an over-budget round trip never creates a passing artifact', (t) => {
  const dir = temp(t);
  const data = Array.from({ length: 16 }, (_, i) => 'd' + i).join(',');
  writeFileSync(
    join(dir, 'wide.sv'),
    'module wide(input logic clk,rst,' +
      data +
      ", output logic q); always_ff @(posedge clk) if(rst) q <= 1'b0; else q <= d0; endmodule",
  );
  const result = spawnSync(process.execPath, [cli, 'wide.sv', 'out'], {
    cwd: dir,
    encoding: 'utf8',
  });
  assert.equal(result.status, 2, result.stderr);
  assert.equal(JSON.parse(result.stdout).roundTrip.status, 'UNKNOWN');
  assert.equal(existsSync(join(dir, 'out')), false);
});

test('rejects oversized identifiers and trace expansion before creating an output directory', (t) => {
  const dir = temp(t);
  assert.throws(() => readSequential(example.replace('pipeline', 'x'.repeat(129))), /identifier/);
  const outputs = Array.from({ length: 64 }, (_, i) => 'out' + i + 'o'.repeat(100));
  const circuit =
    'module ff(input logic clk,rst,d,output logic q,' +
    outputs.join(',') +
    '); ' +
    outputs.map((name) => 'assign ' + name + ' = q;').join(' ') +
    " always_ff @(posedge clk) if(rst) q <= 1'b0; else q <= d; endmodule";
  writeFileSync(join(dir, 'ff.sv'), circuit);
  const stimuli = {
    initial: { _seq0: 0 },
    events: Array(2000).fill({ event: 'edge', inputs: { rst: 0, d: 1 } }),
  };
  writeFileSync(join(dir, 'stim.json'), JSON.stringify(stimuli));
  const result = spawnSync(process.execPath, [cli, 'ff.sv', 'out', '--trace', 'stim.json'], {
    cwd: dir,
    encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /trace exceeds evaluation or observation budget/);
  assert.equal(existsSync(join(dir, 'out')), false);
});

test('sequential schema composes with Logic IR, with reference checks in the validator', () => {
  const schemaUrl = (rel) => new URL('../../spec/' + rel, import.meta.url);
  const validator = new Ajv({ strict: true, ownProperties: true });
  for (const name of ['logic-ir', 'sequential-ir']) {
    const url = schemaUrl(name + '/' + name + '.schema.json');
    validator.addSchema(JSON.parse(readFileSync(url, 'utf8')), url.href);
  }
  const verify = validator.getSchema(schemaUrl('sequential-ir/sequential-ir.schema.json').href);
  const { ir } = readSequential(example);
  assert.equal(verify(ir), true);
  for (const change of [
    (x) => (x.logic.nodes[0].args = []),
    (x) => (x.clock.edge = 'both'),
    (x) => (x.registers[0].reset = true),
    (x) => x.portOrder.push('clk'),
  ]) {
    const copy = structuredClone(ir);
    change(copy);
    assert.equal(verify(copy), false);
    assert.throws(() => validateSequentialIR(copy));
  }
  ir.registers[0].next = 'not_declared';
  assert.equal(verify(ir), true);
  assert.throws(() => validateSequentialIR(ir), { code: 'INVALID_NEXT' });
});
