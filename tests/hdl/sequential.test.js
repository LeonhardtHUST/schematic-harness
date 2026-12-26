import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { lowerXor } from '../../packages/logic/lower-xor.js';
import { emitSequential, readSequential } from '../../packages/hdl/sequential.js';
import {
  runTrace,
  sequentialInterface,
  validateSequentialIR,
} from '../../packages/logic/sequential.js';

function fixture(name) {
  return readFileSync(
    new URL('../../docs/evidence/hdl/sequential/' + name + '.sv', import.meta.url),
    'utf8',
  );
}
const bit = (n, index) => (n >> index) & 1;
const bits = (names, n) => Object.fromEntries(names.map((name, i) => [name, bit(n, i)]));
const edge = (inputs) => ({ event: 'edge', inputs });

// Handwritten state encodings and behavior, independent of the decoded equations.
const pipeline = {
  module: 'pipeline',
  source: fixture('pipeline'),
  width: 2,
  inputs: ['en', 'd'],
  outputs: ['first', 'last', 'odd'],
  clock: { name: 'clk', edge: 'posedge' },
  reset: { name: 'rst_n', active: 0, kind: 'async' },
  next: (s, { en, d, rst_n }) => (rst_n ? (en ? ((s & 1) << 1) | d : s) : 2),
  observe: (s) => ({ first: s & 1, last: bit(s, 1), odd: Number(s === 1 || s === 2) }),
  // From reset, load the older bit and then the newer bit.
  load: (s) => [
    { en: 1, d: bit(s, 1), rst_n: 1 },
    { en: 1, d: s & 1, rst_n: 1 },
  ],
  mutant: (source) => source.replace(' or negedge rst_n', ''),
};
const counter = {
  module: 'count3',
  source: fixture('counter'),
  width: 3,
  inputs: ['en'],
  outputs: ['q0', 'q1', 'q2'],
  clock: { name: 'clk', edge: 'negedge' },
  reset: { name: 'rst', active: 1, kind: 'sync' },
  next: (s, { en, rst }) => (rst ? 0 : (s + en) % 8),
  observe: (s) => bits(['q0', 'q1', 'q2'], s),
  load: (s) => Array.from({ length: s }, () => ({ en: 1, rst: 0 })),
  mutant: (source) => source.replace('negedge clk', 'posedge clk'),
};

function* cases(spec) {
  const pins = [...spec.inputs, spec.reset.name];
  for (let s = 0; s < 2 ** spec.width; s++)
    for (let n = 0; n < 2 ** pins.length; n++) {
      const inputs = bits(pins, n);
      yield { s, inputs, next: spec.next(s, inputs) };
    }
}

function exportsOf(ir) {
  const { target, witness } = lowerXor(ir.logic);
  assert.ok(witness.length);
  return [emitSequential(ir), emitSequential({ ...ir, logic: target })];
}

for (const spec of [pipeline, counter]) {
  test(
    spec.module + ' covers every edge transition before and after SystemVerilog emission',
    () => {
      const { ir } = readSequential(spec.source);
      const readbacks = exportsOf(ir).map((text) => readSequential(text).ir);
      for (const graph of [ir, ...readbacks]) {
        assert.deepEqual(graph.portOrder, [
          'clk',
          spec.reset.name,
          ...spec.inputs,
          ...spec.outputs,
        ]);
        assert.equal(graph.logic.module, spec.module);
        assert.deepEqual(graph.clock, spec.clock);
        assert.deepEqual(graph.reset, spec.reset);
        const { inputs, outputs, state } = sequentialInterface(graph);
        assert.deepEqual(inputs, spec.inputs);
        assert.deepEqual(outputs, spec.outputs);
        assert.equal(state.length, spec.width);
        let clocks = 0,
          assertions = 0;
        for (const row of cases(spec)) {
          const initial = bits(state, row.s);
          const expected = [{ state: bits(state, row.next), outputs: spec.observe(row.next) }];
          assert.deepEqual(runTrace(graph, { initial, events: [edge(row.inputs)] }), expected);
          clocks++;
          if (spec === pipeline && !row.inputs.rst_n) {
            assert.deepEqual(
              runTrace(graph, { initial, events: [{ event: 'assert', inputs: row.inputs }] }),
              expected,
            );
            assertions++;
          }
        }
        assert.equal(clocks, 32);
        assert.equal(assertions, spec === pipeline ? 16 : 0);
      }
    },
  );

  test(
    spec.module + ' verifies every reachable transition and inter-edge behavior in Icarus',
    { skip: process.env.SCHEMATIC_TEST_HDL !== '1' },
    (t) => {
      const cwd = mkdtempSync(join(tmpdir(), 'seq-sim-'));
      t.after(() => rmSync(cwd, { recursive: true, force: true }));
      const { tb, expected } = testbench(spec);
      writeFileSync(join(cwd, 'tb.sv'), tb);
      assert.equal(expected.length, 128);
      const outputs = exportsOf(readSequential(spec.source).ir);
      for (const text of [spec.source, ...outputs]) assert.deepEqual(simulate(cwd, text), expected);
      const altered = simulate(cwd, spec.mutant(spec.source));
      // A synchronous replacement misses an inter-edge assertion. A positive
      // edge counter updates too late for the falling-edge observation.
      const sample = spec === pipeline ? 1 : 2;
      assert.equal(altered.length, expected.length);
      assert.ok(altered.some((v, i) => i % 4 === sample && v !== expected[i]));
    },
  );
}

function testbench(spec) {
  const pins = [...spec.inputs, spec.reset.name];
  const names = ['clk', ...pins, ...spec.outputs];
  const active = Number(spec.clock.edge === 'posedge');
  const lines = [
    'module tb;',
    'reg clk,' + pins.join(',') + ';',
    'wire ' + spec.outputs.join(',') + ';',
    spec.module + ' dut(' + names.map((n) => '.' + n + '(' + n + ')').join(',') + ');',
    'initial begin',
  ];
  const expected = [];
  function sample(s) {
    const values = spec.observe(s);
    lines.push('$display("%b",{' + spec.outputs.join(',') + '});');
    expected.push(spec.outputs.map((name) => values[name]).join(''));
  }
  const drive = (inputs) =>
    lines.push(pins.map((name) => name + '=' + inputs[name] + ';').join(' ') + ' #1;');
  const clock = (n) => lines.push('clk=' + n + '; #1;');
  const reset = { ...bits(spec.inputs, 0), [spec.reset.name]: spec.reset.active };
  clock(1 - active);
  for (const { s, inputs, next } of cases(spec)) {
    // Reach the requested state through real clock cycles, never by forcing Q.
    for (const setup of [reset, ...spec.load(s)]) {
      drive(setup);
      clock(active);
      clock(1 - active);
    }
    sample(s);
    drive(inputs);
    sample(spec === pipeline && !inputs.rst_n ? 2 : s);
    clock(active);
    sample(next);
    clock(1 - active);
    sample(next);
  }
  lines.push('end', 'endmodule', '');
  return { tb: lines.join('\n'), expected };
}

function simulate(cwd, source) {
  writeFileSync(join(cwd, 'dut.sv'), source);
  const options = { cwd, encoding: 'utf8', timeout: 30000 };
  const base = process.env.IVERILOG_BASE;
  execFileSync(
    'iverilog',
    [...(base ? ['-B', base] : []), '-g2012', '-s', 'tb', '-o', 'test.vvp', 'dut.sv', 'tb.sv'],
    options,
  );
  return execFileSync('vvp', ['test.vvp'], options).trim().split(/\r?\n/);
}

test('asynchronous assertion between edges, simultaneous writes and post-update sampling', () => {
  const { ir, origins } = readSequential(pipeline.source);
  const { offset, endOffset } = origins[ir.registers[1].next].assignment;
  assert.match(pipeline.source.slice(offset, endOffset), /^b <= db/);
  const trace = {
    initial: { a: 1, b: 1 },
    events: [
      { event: 'assert', inputs: { en: 1, d: 1, rst_n: 0 } },
      edge({ en: 1, d: 1, rst_n: 1 }),
      edge({ en: 0, d: 0, rst_n: 1 }),
      edge({ en: 1, d: 0, rst_n: 1 }),
      edge({ en: 1, d: 0, rst_n: 1 }),
    ],
  };
  const expected = [2, 1, 1, 2, 0].map((s) => ({
    state: bits(['a', 'b'], s),
    outputs: pipeline.observe(s),
  }));
  const frozen = structuredClone(trace);
  assert.deepEqual(runTrace(ir, trace), expected);
  assert.deepEqual(trace, frozen);
  const wrong = readSequential(pipeline.source.replace('en ? a : b', 'en ? d : b')).ir;
  assert.equal(runTrace(wrong, trace)[1].outputs.last, 1);
  assert.equal(expected[1].outputs.last, 0);
});

test('parallel output registers wrap together and a broken carry is observable', () => {
  function outputs(text) {
    const { ir } = readSequential(text);
    const initial = bits(sequentialInterface(ir).state, 7);
    const events = [1, 0, 1, 1, 1].map((en, i) => edge({ en, rst: Number(i === 4) }));
    return runTrace(ir, { initial, events }).map((r) => r.outputs);
  }
  const expected = [0, 0, 1, 2, 0].map(counter.observe);
  assert.deepEqual(outputs(counter.source), expected);
  assert.deepEqual(outputs(counter.source.replace('q2 ^ c2', 'q2 ^ c1'))[3], counter.observe(6));
});

test('rejects unsupported procedural syntax, controls and partial or ambiguous equations', () => {
  for (const [match, replacement, reason] of [
    ['negedge rst_n', 'posedge rst_n', /inconsistent/],
    ['negedge rst_n', 'negedge en', /inconsistent/],
    ['posedge clk', 'posedge a', /control/],
    ['posedge clk', 'posedge rst_n', /inconsistent/],
    ['a <= da', 'a = da', /expected <=/],
    ['a <= da', 'a <= clk', /controls cannot drive data/],
    ['a <= da', 'a <= rst_n', /controls cannot drive data/],
    ['a <= da', 'a <= unknown', /unknown signal/],
    ["b <= 1'b1;", '', /incomplete reset/],
    ["b <= 1'b1;", 'b <= en;', /constant reset/],
    ['b <= db;', 'b <= db; b <= da;', /unique/],
    ['assign first = a;', 'assign a = b;', /single driver/],
    ['odd = a ^ b;', 'odd = odd ^ a;', /read before/],
    ['assign first = a;', 'assign first = first;', /cycle/],
    ['assign last = b;', '', /undriven/],
    ['endmodule', 'endmodule module extra', /single module/],
    ['logic a,', 'logic always_comb,', /identifier/],
  ]) {
    assert.throws(
      () => readSequential(pipeline.source.replace(match, replacement)),
      (error) => {
        assert.equal(error.name, 'VerilogError');
        assert.ok(error.line >= 1 && error.column >= 1);
        assert.match(error.message, reason);
        return true;
      },
      match + ' -> ' + replacement,
    );
  }
  assert.throws(
    () => readSequential(counter.source.replace('c1 = en & q0;', 'c1 = en & c2;')),
    /read before/,
  );
});

test('checks state cuts, distinct controls, reset bits and combinational cycles', () => {
  for (const [mutate, code] of [
    [(ir) => (ir.ir_version = 'sequential-ir/2.0'), 'UNSUPPORTED_VERSION'],
    [(ir) => (ir.clock.edge = 'both'), 'INVALID_CLOCK'],
    [(ir) => (ir.reset.kind = 'none'), 'INVALID_RESET'],
    [(ir) => (ir.reset.active = -0), 'INVALID_BIT'],
    [(ir) => (ir.clock.name = 'rst_n'), 'INVALID_CONTROL'],
    [(ir) => (ir.reset.name = 'a'), 'INVALID_CONTROL'],
    [(ir) => (ir.portOrder[0] = ir.portOrder[1]), 'INVALID_PORT_ORDER'],
    [(ir) => ir.portOrder.pop(), 'INVALID_PORT_ORDER'],
    [(ir) => (ir.registers = []), 'MISSING_STATE'],
    [(ir) => (ir.registers[1].name = 'a'), 'INVALID_STATE'],
    [(ir) => (ir.registers[1].next = ir.registers[0].next), 'INVALID_NEXT'],
    [(ir) => (ir.registers[0].reset = true), 'INVALID_BIT'],
    [(ir) => (ir.registers[0].extra = 'hidden'), 'INVALID_SHAPE'],
    [(ir) => (ir.logic.nodes[0].args[0] = ir.logic.nodes[0].id), 'COMBINATIONAL_CYCLE'],
    [
      (ir) => (ir.logic.ports = ir.logic.ports.filter((p) => !pipeline.outputs.includes(p.name))),
      'MISSING_OUTPUT',
    ],
  ]) {
    const { ir } = readSequential(pipeline.source);
    mutate(ir);
    assert.throws(() => validateSequentialIR(ir), { code });
    assert.throws(() => emitSequential(ir), { code });
  }
});

test('nonstandard positional ports and generated wire names survive re-emission', () => {
  const source = `module marker(output logic q,input logic en,clk,output logic y,input logic rst);
    logic _seq0;
    assign _seq0 = q ^ en;
    assign y = ~q;
    always_ff @(posedge clk) if (rst) q <= 1'b0; else q <= _seq0;
  endmodule`;
  const { ir } = readSequential(source);
  for (const text of [source, ...exportsOf(ir)]) {
    const { ir: graph } = readSequential(text);
    assert.deepEqual(graph.portOrder, ['q', 'en', 'clk', 'y', 'rst']);
    const initial = bits(sequentialInterface(graph).state, 0);
    const events = [1, 0, 1].map((en) => edge({ en, rst: 0 }));
    assert.deepEqual(
      runTrace(graph, { initial, events }).map((r) => r.outputs),
      [
        { q: 1, y: 0 },
        { q: 1, y: 0 },
        { q: 0, y: 1 },
      ],
    );
  }
});

test('traces require explicit binary initial state, complete edge samples and legal reset events', () => {
  const { ir } = readSequential(pipeline.source);
  const initial = { a: 1, b: 0 },
    inputs = { en: 0, d: 1, rst_n: 1 };
  assert.deepEqual(runTrace(ir, { initial, events: [] }), []);
  for (const [trace, code] of [
    [{ initial: { a: 1 }, events: [] }, 'INVALID_SHAPE'],
    [{ initial: { a: 'X', b: 1 }, events: [] }, 'INVALID_BIT'],
    [{ initial, events: [edge({ en: 1, d: 0 })] }, 'INVALID_SHAPE'],
    [{ initial, events: [edge({ ...inputs, clk: 1 })] }, 'INVALID_SHAPE'],
    [{ initial, events: [edge({ ...inputs, d: -0 })] }, 'INVALID_BIT'],
    [{ initial, events: [{ event: 'assert', inputs }] }, 'INVALID_EVENT'],
    [{ initial, events: [{ event: 'fall', inputs }] }, 'INVALID_EVENT'],
    [{ initial, events: Array(1) }, 'INVALID_SHAPE'],
  ])
    assert.throws(() => runTrace(ir, trace), { code });
  const sync = readSequential(counter.source).ir;
  assert.throws(
    () =>
      runTrace(sync, {
        initial: bits(sequentialInterface(sync).state, 1),
        events: [{ event: 'assert', inputs: { en: 1, rst: 1 } }],
      }),
    { code: 'INVALID_EVENT' },
  );
});
