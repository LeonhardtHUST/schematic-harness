import Ajv from 'ajv/dist/2020.js';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { emitSequential, readSequential } from '../../packages/hdl/sequential.js';
import { compareSequentialVectors } from '../../packages/equivalence/sequential-vector.js';
import {
  validateSequentialVector,
  runVectorTrace,
} from '../../packages/logic/sequential-vector.js';
import { lowerXor } from '../../packages/logic/lower-xor.js';
import { evaluateLogic } from '../../packages/logic/index.js';

const file = (path) => fileURLToPath(new URL('../../' + path, import.meta.url));
const example = file('docs/evidence/hdl/state-vector/lanes.sv');
const events = file('docs/evidence/hdl/state-vector/events.json');
const text = (path) => readFileSync(path, 'utf8');
const source = text(example);
const wideFile = file('docs/evidence/hdl/state-vector/wide.sv');
const trace = JSON.parse(text(events));
const parse = (sv) => readSequential(sv, { vector: true }).ir;
const word = (n) => n.toString(2).padStart(2, '0');
const reset = { a: '01', b: '10' };
function sequence() {
  const ir = parse(source);
  const lowered = lowerXor(ir.core.logic);
  return [
    source,
    emitSequential(ir),
    emitSequential({ ...ir, core: { ...ir.core, logic: lowered.target } }),
  ];
}
function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'seq-vector-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
// All 16 states can be reached by two active clock edges. This reference
// never reads the IR to infer lane order, next values or observations.
function* cases() {
  for (let a = 0; a < 4; a++)
    for (let b = 0; b < 4; b++)
      for (let d = 0; d < 4; d++)
        for (const en of [0, 1])
          for (const rst_n of [0, 1]) {
            const initial = { a: word(a), b: word(b) };
            const inputs = { d: word(d), en, rst_n };
            const state = !rst_n ? reset : en ? { a: inputs.d, b: initial.a } : initial;
            const outputs = {
              first: state.a,
              last: state.b,
              mix: word(parseInt(state.a, 2) ^ parseInt(state.b, 2)),
            };
            yield { initial, inputs, state, outputs };
          }
}
test('packed state preserves simultaneous writes, MSB order, enable and active-low reset at every event', () => {
  const { ir, origins } = readSequential(source, { vector: true });
  const { offset, endOffset } = origins[ir.core.registers[2].next].assignment;
  assert.match(source.slice(offset, endOffset), /^b <= db/);
  assert.deepEqual(
    ir.state.map((s) => s.bits.map((b) => b.index)),
    [
      [2, 1],
      [6, 7],
    ],
  );
  assert.throws(() => readSequential(source), /unsupported token/);
  for (const raw of sequence()) {
    const other = parse(raw);
    assert.deepEqual(other.ports, ir.ports);
    assert.deepEqual(other.state, ir.state);
    const cut = compareSequentialVectors(ir, other);
    assert.equal(cut.status, 'PASS');
    assert.equal(cut.checked, 128);
    let count = 0;
    for (const { initial, inputs, state, outputs } of cases()) {
      for (const event of inputs.rst_n ? ['edge'] : ['assert', 'edge']) {
        assert.deepEqual(runVectorTrace(other, { initial, events: [{ event, inputs }] }), [
          { state, outputs },
        ]);
        count++;
      }
    }
    assert.equal(count, 384);
  }
});
test('packed output registers, one-bit ranges and slices retain declarations, initial state and source indices', () => {
  const sv = `module bank(input logic rst, input logic [4:7] data, output logic [9:8] q,
    input logic clk, output logic [1:1] low, output logic par);
    assign low[1] = q[8];
    assign par = q[9] ^ q[8];
    always_ff @(negedge clk) if (rst) q <= 2'b11; else q <= data[5:6];
    endmodule`;
  const ir = parse(sv);
  const raw = emitSequential(ir);
  assert.match(raw, /output logic \[9:8\] q, input logic clk, output logic \[1:1\] low/);
  const readback = parse(raw);
  assert.equal(compareSequentialVectors(ir, readback).status, 'PASS');
  const events = [0, 1].map((rst) => ({ event: 'edge', inputs: { rst, data: '1100' } }));
  assert.deepEqual(runVectorTrace(readback, { initial: { q: '00' }, events }), [
    { state: { q: '10' }, outputs: { q: '10', low: '0', par: 1 } },
    { state: { q: '11' }, outputs: { q: '11', low: '1', par: 0 } },
  ]);
  assert.throws(() => parse(sv.replace('data[5:6]', 'data[6:5]')), /reverses/);
  const bad = structuredClone(ir);
  bad.core.logic.ports.find((p) => p.name === 'q_9').source = '__reg_1';
  assert.throws(() => validateSequentialVector(bad), /state bit/);
});
test('trace differences cite declared indices; passing examples never certify a wrong cut', () => {
  const ir = parse(source);
  const bad = parse(source.replace('db = en ? a', 'db = en ? d'));
  const result = compareSequentialVectors(ir, bad, trace);
  assert.equal(result.status, 'FAIL');
  assert.equal(result.trace.index, 2);
  assert.deepEqual(result.trace.differences, [
    { group: 'state', signal: 'b[6]', left: 0, right: 1 },
    { group: 'outputs', signal: 'last[6]', left: 0, right: 1 },
    { group: 'outputs', signal: 'mix[9]', left: 1, right: 0 },
  ]);
  const prefix = compareSequentialVectors(ir, bad, { ...trace, events: trace.events.slice(0, 2) });
  assert.equal(prefix.status, 'FAIL');
  assert.equal(prefix.trace.checked, 2);
  const inverted = parse(source.replace('[4:5]', '[5:4]'));
  assert.equal(compareSequentialVectors(ir, inverted).reason, 'PACKED_INTERFACE_MISMATCH');
  const sync = parse(source.replace(' or negedge rst_n', ''));
  assert.equal(compareSequentialVectors(ir, sync, trace).reason, 'CONTROL_MISMATCH');
  const changedReset = parse(source.replace("2'b01", "2'b11"));
  const fault = compareSequentialVectors(ir, changedReset, trace);
  assert.equal(fault.status, 'FAIL');
  assert.equal(fault.trace.index, 0);
});
test('rejects mixed widths, reversed selections, implicit truncation, invalid controls and unbounded expansion', () => {
  for (const [from, to, re] of [
    ['[4:5]', '[4:6]', /operand width/],
    ['d : a', 'd[5:4] : a', /reverses/],
    ['d : a', 'd[3:4] : a', /outside/],
    ['d : a', 'd[5] : a', /width/],
    ['en ? d', 'd ? d', /selector/],
    ['en ? d', 'd & en ? d', /selector/],
    ['en ? d', 'en ? d & en', /width/],
    ["2'b01", "1'b0", /literal/],
    ["2'b01", "2'b0x", /literal/],
    ['logic clk', 'logic [0:0] clk', /scalar control/],
    ['[4:5]', '[4:65536]', /decimal index/],
    ['[4:5]', '[4:260]', /exceeds 256/],
    ['a <= da', 'a[2] <= da[2]', /whole/],
    ['en, input', 'en, d_4, input', /duplicate/],
    ['logic [2:1] a', 'logic __reg_1; logic [2:1] a', /reserved/],
    ['da = en ? d : a', 'da = ' + Array(16010).fill('d').join(' ^ '), /expanded/],
  ])
    assert.throws(() => parse(source.replace(from, to)), re);
});
test('cross-checks JSON Schema, packed metadata, state names, user event widths and work budgets', () => {
  const schemas = new Ajv({ strict: true, ownProperties: true });
  const url = (name) =>
    new URL('../../spec/' + name + '/' + name + '.schema.json', import.meta.url);
  for (const name of ['logic-ir', 'sequential-ir', 'sequential-vector'])
    schemas.addSchema(JSON.parse(text(url(name))), url(name).href);
  const verify = schemas.getSchema(url('sequential-vector').href);
  const ir = parse(source);
  assert.equal(verify(ir), true);
  for (const change of [
    (o) => o.ports[3].bits.reverse(),
    (o) => o.state[1].bits.pop(),
    (o) => o.state.reverse(),
    (o) => o.ports.reverse(),
    (o) => (o.state[0].bits[1].name = 'b_7'),
    (o) => (o.state[1].direction = 'wire'),
    (o) => (o.ports[1].left = 0),
    (o) => (o.ports[4].right = 10000),
    (o) => (o.state[1].extra = 1),
    (o) => (o.state[0].name = 'clk'),
  ]) {
    const copy = structuredClone(ir);
    change(copy);
    assert.throws(() => validateSequentialVector(copy));
    assert.throws(() => emitSequential(copy));
  }
  const missing = structuredClone(ir);
  delete missing.core;
  assert.equal(verify(missing), false);
  for (const digit of ['1', '0X', '111', 1]) {
    const stimulus = structuredClone(trace);
    stimulus.events[0].inputs.d = digit;
    assert.throws(() => runVectorTrace(ir, stimulus), { code: 'INVALID_BIT' });
  }
  assert.throws(
    () => runVectorTrace(ir, { ...trace, events: Array(50000).fill(trace.events[0]) }),
    { code: 'TRACE_LIMIT' },
  );
});
test('CLI checks disk readback, JSON re-emission, first failing event, no overwrite and budget refusals', (t) => {
  const cwd = temp(t);
  const cli = file('scripts/hdl-sequential.mjs');
  const run = (...args) =>
    spawnSync(process.execPath, [cli, ...args, '--vector'], { cwd, encoding: 'utf8' });
  const result = run(example, 'out', '--lower-xor', '--trace', events);
  assert.equal(result.status, 0, result.stderr);
  const get = (name) => JSON.parse(text(join(cwd, 'out', name + '.json')));
  assert.deepEqual(get('readback'), parse(text(join(cwd, 'out/emitted.sv'))));
  assert.equal(get('lowering').witness.length, 2);
  assert.equal(get('comparison').roundTrip.checked, 128);
  assert.deepEqual(get('samples'), runVectorTrace(get('sequential'), trace));
  assert.equal(run('out/sequential.json', 'again', '--against', 'out/readback.json').status, 0);
  assert.match(run(example, 'out').stderr, /EEXIST/);
  writeFileSync(join(cwd, 'fault.sv'), source.replace('db = en ? a', 'db = en ? d'));
  const bad = run(example, 'bad', '--against', 'fault.sv', '--trace', events);
  assert.equal(bad.status, 1);
  assert.equal(JSON.parse(bad.stdout).against.trace.index, 2);
  assert.equal(existsSync(join(cwd, 'bad')), false);
  const bits = Array.from({ length: 17 }, (_, i) => 'x[' + i + ']').join(' ^ ');
  writeFileSync(
    join(cwd, 'wide.sv'),
    "module fan(input logic clk,rst, input logic [0:16] x, output logic y); always_ff @(posedge clk) if(rst) y <= 1'b0; else y <= " +
      bits +
      '; endmodule',
  );
  const wide = run('wide.sv', 'unknown');
  assert.equal(wide.status, 2);
  assert.equal(JSON.parse(wide.stdout).roundTrip.status, 'UNKNOWN');
  assert.equal(existsSync(join(cwd, 'unknown')), false);
  const packed = run(wideFile, 'byte', '--lower-xor');
  assert.equal(packed.status, 0, packed.stderr);
  for (const comparison of Object.values(JSON.parse(packed.stdout))) {
    assert.equal(comparison.method, 'output-cones');
    assert.equal(comparison.completed, 32);
    assert.equal(comparison.checked, 176);
  }
});
test(
  'Icarus independently checks original, emitted, four-NAND and miswired vector pipelines',
  { skip: process.env.SCHEMATIC_TEST_HDL !== '1' },
  (t) => {
    const cwd = temp(t);
    const tb = [
      'module tb;',
      'logic clk, rst_n, en;',
      'logic [4:5] d;',
      'wire [2:1] first; wire [6:7] last; wire [9:8] mix;',
      'pipe2 dut(clk, rst_n, en, d, first, last, mix);',
      'initial begin clk=0;',
    ];
    const expected = [],
      faulty = [];
    const row = (a, b) => a + b + word(parseInt(a, 2) ^ parseInt(b, 2));
    function sample({ a, b }, activeReset = false) {
      expected.push(row(a, b));
      // With b[6] wired to d[4], both active writes end with the same
      // high bit even during setup. The two distinct reset words stay intact.
      faulty.push(row(a, activeReset ? b : a[0] + b[1]));
      tb.push('$display("%b",{first,last,mix});');
    }
    const drive = (d, r = 1, en = 1) =>
      tb.push("d=2'b" + d + '; en=' + en + '; rst_n=' + r + '; #1;');
    const tick = () => tb.push('clk=1; #1; clk=0; #1;');
    for (const { initial, inputs, state } of cases()) {
      drive(initial.b, 0);
      tick();
      drive(initial.b);
      tick();
      drive(initial.a);
      tick();
      sample(initial);
      drive(inputs.d, inputs.rst_n, inputs.en);
      sample(inputs.rst_n ? initial : reset, !inputs.rst_n);
      tb.push('clk=1; #1;');
      sample(state, !inputs.rst_n);
      tb.push('clk=0; #1;');
      sample(state, !inputs.rst_n);
    }
    tb.push('end endmodule');
    writeFileSync(join(cwd, 'tb.sv'), tb.join('\n'));
    const options = { cwd, encoding: 'utf8', timeout: 30000 };
    function run(sv) {
      writeFileSync(join(cwd, 'dut.sv'), sv);
      const base = process.env.IVERILOG_BASE;
      execFileSync(
        'iverilog',
        [
          ...(base ? ['-B', base] : []),
          '-g2012',
          '-s',
          'tb',
          '-o',
          'observe.vvp',
          'dut.sv',
          'tb.sv',
        ],
        options,
      );
      return execFileSync('vvp', ['observe.vvp'], options).trim().split(/\r?\n/);
    }
    assert.equal(expected.length, 1024);
    const designs = sequence();
    for (const raw of designs) assert.deepEqual(run(raw), expected);
    const altered = run(designs[2].replace('en & a[2]', 'en & d[4]'));
    assert.deepEqual(altered, faulty);
    assert.equal(altered.filter((v, i) => v !== expected[i]).length, 320);
  },
);

test('per-output supports include the union, hidden D wires, and replayable full-state counterexamples', () => {
  const raw = text(wideFile);
  const ir = parse(raw);
  const wrong = parse(raw.replace('en ? stage : q', 'en ? data : q'));
  const result = compareSequentialVectors(ir, wrong);
  assert.equal(result.method, 'output-cones');
  assert.equal(result.status, 'FAIL');
  assert.equal(result.completed, 0);
  const { inputs } = result.counterexample;
  assert.equal(Object.keys(inputs).length, 25);
  const left = evaluateLogic(ir.core.logic, inputs);
  const right = evaluateLogic(wrong.core.logic, inputs);
  assert.notEqual(left[ir.core.registers[0].next], right[wrong.core.registers[0].next]);
  assert.ok(result.differentBits.includes('q[15]'));
  const noOutput = raw.replace('q ^ stage', 'q ^ q').replace('en ? stage : q', 'en ? q : q');
  const hidden = compareSequentialVectors(
    parse(noOutput),
    parse(noOutput.replace('en ? data : stage', 'en ? q : stage')),
  );
  assert.equal(hidden.status, 'FAIL');
  assert.match(hidden.differentBits[0], /^stage\[/);
  const noStateChange = raw.replace('q ^ stage', 'q ^ data');
  const out = compareSequentialVectors(ir, parse(noStateChange));
  assert.equal(out.status, 'FAIL');
  assert.match(out.differentBits[0], /^mix\[/);
  // Each output separately fits the original truth-table budget, but the
  // aggregate truth columns exceed the bound, including repeated drivers.
  const names = Array.from({ length: 16 }, (_, i) => 'p' + i);
  const outputs = Array.from({ length: 15 }, (_, i) => 'z' + i);
  const fanout = parse(
    'module fanout(input logic clk, rst, ' +
      names.join(',') +
      ', output logic q,' +
      outputs.join(',') +
      '); logic t; assign t=' +
      names.join(' ^ ') +
      '; ' +
      outputs.map((k) => 'assign ' + k + '=t;').join(' ') +
      " always_ff @(posedge clk) if(rst) q <= 1'b0; else q <= q; endmodule",
  );
  const over = compareSequentialVectors(fanout, fanout);
  assert.equal(over.status, 'UNKNOWN');
  assert.ok(over.completed >= 1 && over.completed < 17);
});

test(
  'Icarus follows byte-wide descending output register, synchronous reset and both clock levels',
  { skip: process.env.SCHEMATIC_TEST_HDL !== '1' },
  (t) => {
    const cwd = temp(t);
    const byte = (n) => n.toString(2).padStart(8, '0');
    const lines = [
      'module tb;',
      'logic [0:7] data; wire [15:8] q; wire [0:7] mix;',
      'logic clk, rst, en; wide dut(data,q,clk,rst,en,mix);',
      'initial begin clk=1;',
    ];
    const expected = [],
      events = [];
    let q = 0,
      stage = 0;
    function tick(data, rst, en) {
      lines.push(
        'data=' +
          data +
          '; rst=' +
          rst +
          '; en=' +
          en +
          '; #1; clk=0; #1; $display("%b",{q,mix}); clk=1; #1; $display("%b",{q,mix});',
      );
      if (rst) [q, stage] = [0, 0xa5];
      else if (en) [q, stage] = [stage, data];
      expected.push({
        state: { q: byte(q), stage: byte(stage) },
        outputs: { q: byte(q), mix: byte(q ^ stage) },
      });
      events.push({ event: 'edge', inputs: { data: byte(data), rst, en } });
    }
    tick(0, 1, 1);
    for (let i = 0; i < 256; i++) {
      tick(255 - i, 0, 0);
      tick(i, 0, 1);
    }
    tick(0, 1, 0);
    lines.push('end endmodule');
    writeFileSync(join(cwd, 'tb.sv'), lines.join('\n'));
    const expectedRows = expected.flatMap(({ outputs: { q, mix } }) => [q + mix, q + mix]);
    assert.equal(expectedRows.length, 1028);
    const options = { cwd, encoding: 'utf8', timeout: 30000 };
    const initial = { q: byte(0), stage: byte(0) };
    const original = parse(text(wideFile));
    const lowered = lowerXor(original.core.logic);
    for (const sv of [
      text(wideFile),
      emitSequential(original),
      emitSequential({ ...original, core: { ...original.core, logic: lowered.target } }),
    ]) {
      assert.deepEqual(runVectorTrace(parse(sv), { initial, events }), expected);
      writeFileSync(join(cwd, 'dut.sv'), sv);
      const base = process.env.IVERILOG_BASE;
      execFileSync(
        'iverilog',
        [
          ...(base ? ['-B', base] : []),
          '-g2012',
          '-s',
          'tb',
          '-o',
          'observe.vvp',
          'dut.sv',
          'tb.sv',
        ],
        options,
      );
      const rows = execFileSync('vvp', ['observe.vvp'], options).trim().split(/\r?\n/);
      assert.deepEqual(rows, expectedRows);
    }
  },
);
