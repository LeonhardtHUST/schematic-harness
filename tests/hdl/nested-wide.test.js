import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { rotatedFixture, selectedFixture } from '../../formal/lean/nested/pipeline.mjs';
import { checkSequentialDiagram } from '../../packages/hdl/sequential-diagram.js';
import { prepareDesign } from '../../packages/hdl/design.js';
import { emitSequential, readSequential } from '../../packages/hdl/sequential.js';
import { readSequentialHierarchy } from '../../packages/hdl/sequential-hierarchy.js';
import { runVectorTrace } from '../../packages/logic/sequential-vector.js';

const source = (name) =>
  readFileSync(new URL('../../docs/evidence/hdl/nested/' + name + '.sv', import.meta.url), 'utf8');
const tower = source('tower');
const rack = tower + source('rack');
const panel = rack + source('panel');
const leaves = ['lo.a.q', 'lo.b.q', 'hi.a.q', 'hi.b.q'];
const stages = ['first', 'last'].flatMap((name) => leaves.map((path) => name + '.' + path));

// Independent word-level specification. Every stage reads the pre-edge
// state, even when two instances have identical module and parameter names.
function vectors(paths, width) {
  const banks = paths.map((p) => p.replaceAll('.', '__'));
  const binary = (n) => n.toString(2).padStart(width, '0');
  const msb = 1n << BigInt(width - 1),
    mask = 2n * msb - 1n;
  let state = banks.map(() => mask);
  const initial = Object.fromEntries(banks.map((b) => [b, binary(mask)]));
  const events = [],
    expected = [];
  function sample(value, rst_n = 1, event = 'edge') {
    events.push({ event, inputs: { rst_n, data: binary(value) } });
    state = state.map((v, i) => (rst_n ? v ^ (i ? state[i - 1] : value) : 0n));
    expected.push([...state, state.at(-1)].map(binary).join(' '));
  }
  sample(mask, 0, 'assert');
  sample(msb, 0);
  for (let i = 0; i < width; i++) sample(1n << BigInt(i));
  for (const value of [mask, msb, 1n, mask ^ 1n, mask ^ msb]) sample(value);
  for (const _ of paths) sample(0n);
  sample(0n, 0, 'assert');
  sample(msb | 1n);
  for (const _ of paths) sample(0n);
  function run(ir) {
    return runVectorTrace(ir, { initial, events }).map(({ state, outputs }) =>
      [...banks.map((b) => state[b]), outputs.out].join(' '),
    );
  }
  return { run, events, expected };
}

// Observe only ports, before and after each complete reset-free window.
// A per-stage comparison alone would not catch a mistaken latency contract.
function checkResponse(events, samples, cycles, input = 'data', position = -1) {
  const read = (i) => BigInt('0b' + samples[i].split(' ').at(position));
  let windows = 0;
  for (let end = cycles; end < samples.length; end++) {
    const start = end - cycles;
    const span = events.slice(start + 1, end + 1);
    if (span.some(({ event, inputs }) => event !== 'edge' || !inputs.rst_n)) continue;
    const first = BigInt('0b' + span[0].inputs[input]);
    assert.equal(read(end), read(start) ^ first, input + ' at edge ' + end);
    windows++;
  }
  assert.ok(windows > 1);
}

function simulate(cwd, text, top, width, paths, events, flat) {
  const names = paths.map((p) => 'dut.' + (flat ? p.replaceAll('.', '__') : p));
  const mixed = top === 'panel';
  const extra = mixed
    ? 'logic [0:0] flag; wire [0:0] parity; logic [0:3] aux; wire [3:0] check;'
    : '';
  if (mixed) names.push('parity', 'check');
  const stimulus = events.map(
    ({ event, inputs }) =>
      (mixed ? `flag = 1'b${inputs.flag}; aux = 4'b${inputs.aux}; ` : '') +
      `sample(${inputs.rst_n},${width}'b${inputs.data},${Number(event === 'edge')});`,
  );
  const bench = `module tb;
  logic clk, rst_n;
  ${extra}
  logic [${width - 1}:0] data;
  wire [${width - 1}:0] out;
  ${top} ${flat ? '' : '#(.W(' + width + '))'} dut (.*);
  task sample(input bit reset, input logic [${width - 1}:0] word, input bit edge_en);
    #1 data = word;
    rst_n = reset;
    #1 clk = edge_en;
    #1 $display("${names.map(() => '%b').join(' ')} %b", ${names.join(', ')}, out);
    #1 clk = 0;
  endtask
  initial begin
    clk = 0;
    rst_n = 1;
    ${stimulus.join('\n    ')}
  end
endmodule`;
  return icarus(cwd, text, bench);
}

function icarus(cwd, text, bench) {
  writeFileSync(join(cwd, 'dut.sv'), text);
  writeFileSync(join(cwd, 'tb.sv'), bench);
  const opts = { cwd, encoding: 'utf8', timeout: 30000 };
  const base = process.env.IVERILOG_BASE;
  execFileSync(
    'iverilog',
    [...(base ? ['-B', base] : []), '-g2012', '-s', 'tb', '-o', 'sim', 'dut.sv', 'tb.sv'],
    opts,
  );
  return execFileSync('vvp', ['sim'], opts).trim().split(/\r?\n/);
}

const capture = readFileSync(
  new URL('../../docs/evidence/hdl/registers/capture.sv', import.meta.url),
  'utf8',
);

// Compare every enabled transfer in declared bit order. Each lane also
// sees data changes on disabled edges and a second asynchronous clear.
for (const width of [16, 24, 32, 34]) {
  test('capture advances only on enabled rises at W=' + width, (t) => {
    const zero = '0'.repeat(width);
    const ones = '1'.repeat(width);
    const events = [];
    const add = (rst_n, en, data, event = 'edge') =>
      events.push({ event, inputs: { rst_n, en, data } });
    add(0, 0, zero, 'assert');
    add(1, 0, zero);
    add(1, 1, zero);
    for (let i = 0; i < width; i++) {
      add(1, 1, zero.slice(0, i) + '1' + zero.slice(i + 1));
      for (let j = 0; j < i % 4; j++) add(1, 0, j === 0 ? ones : zero);
    }
    add(1, 1, ones);
    add(0, 1, zero, 'assert');
    add(0, 1, ones);
    add(1, 1, ones);
    const cwd = mkdtempSync(join(tmpdir(), 'capture-hdl-'));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    for (const fault of width === 34 ? [false, true] : [false]) {
      const text = fault ? capture.replace("stage <= '1", "stage <= '0") : capture;
      const { ir } = readSequential(text, { vector: true, parameters: { W: width } });
      const flat = emitSequential(ir);
      const initial = { q: zero, stage: zero, tag: 0 };
      let { q, stage, tag } = initial;
      const expected = events.map(({ inputs: { rst_n, en, data } }) => {
        if (!rst_n) {
          q = zero;
          stage = fault ? zero : ones;
        } else if (en) {
          q = stage;
          stage = data;
        }
        tag = rst_n && en;
        return { state: { q, stage, tag }, outputs: { q, tag } };
      });
      assert.equal(expected[2].outputs.q.at(-1), fault ? '0' : '1');
      for (const target of [ir, readSequential(flat, { vector: true }).ir])
        assert.deepEqual(runVectorTrace(target, { initial, events }), expected);
      if (process.env.SCHEMATIC_TEST_HDL !== '1') continue;
      const rows = expected.map(({ state }) => [state.q, state.stage, state.tag].join(' '));
      const stimuli = events
        .map(
          ({ event, inputs: { rst_n, en, data } }) =>
            `#1 data=${width}'b${data}; rst_n=${rst_n}; en=${en}; #1 clk=${Number(event === 'edge')}; #1 $display("%b %b %b", q, dut.stage, tag); #1 clk=0;`,
        )
        .join('\n');
      for (const [module, param] of [
        [text, '#(.W(' + width + '))'],
        [flat, ''],
      ]) {
        const bench = `module tb;
          logic clk,rst_n,en; logic [2:${width + 1}] data;
          wire [${width - 1}:0] q; wire tag;
          capture ${param} dut (.*);
          initial begin clk=0; rst_n=1;
          ${stimuli}
          end
        endmodule`;
        assert.deepEqual(icarus(cwd, module, bench), rows);
      }
    }
  });
}

test('a 100-package change detector distinguishes all eight three-edge windows from a bypass', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'edge-history-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const text = readFileSync(
    new URL('../../docs/evidence/hdl/design/edge.sv', import.meta.url),
    'utf8',
  );
  const zero = '0'.repeat(34),
    ones = '1'.repeat(34);
  const initial = { q: ones, stage: zero, tag: 1, changed: 1, previous: 1 };
  // The first three post-reset rises are the Lean counterexample. The
  // remaining rises cover every other three-bit window without a reset.
  const word = '0010111000';
  const windows = Array.from({ length: word.length - 2 }, (_, i) => word.slice(i, i + 3));
  assert.equal(new Set(windows).size, 8);
  const events = [
    { event: 'assert', inputs: { rst_n: 0, en: 1, data: zero } },
    ...[...word].map((b, i) => ({
      event: 'edge',
      inputs: {
        rst_n: 1,
        en: Number(b),
        data: (1n << BigInt((i * 11) % 34)).toString(2).padStart(34, '0'),
      },
    })),
  ];
  for (const early of [false, true]) {
    const source = early ? text.replace('previous <= changed;', 'previous <= tag ^ en;') : text;
    const { target, diagram } = prepareDesign({
      kind: 'sequential',
      source,
      top: 'edge_capture',
      params: ['W=34'],
      mode: 'packages',
    }).preview;
    assert.equal(diagram.components.length, 100);
    const { readback } = checkSequentialDiagram(target, diagram);
    const flat = emitSequential(readback);
    let state = initial;
    const expected = events.map(({ inputs: { rst_n, en, data } }) => {
      const diff = state.tag ^ en;
      state = rst_n
        ? {
            q: en ? state.stage : state.q,
            stage: en ? data : state.stage,
            tag: en,
            changed: diff,
            previous: early ? diff : state.changed,
          }
        : { q: zero, stage: ones, tag: 0, changed: 0, previous: 0 };
      const { q, tag, changed, previous } = state;
      return { state, outputs: { q, tag, changed, previous } };
    });
    for (const ir of [target, readback, readSequential(flat, { vector: true }).ir])
      assert.deepEqual(runVectorTrace(ir, { initial, events }), expected);
    assert.equal(expected[3].outputs.previous, Number(early));
    for (const [index, [a, b, c]] of windows.entries()) {
      const { changed, previous } = expected[index + 3].outputs;
      assert.equal(changed, Number(b !== c));
      assert.equal(previous, early ? changed : Number(a !== b));
    }
    if (process.env.SCHEMATIC_TEST_HDL !== '1') continue;
    const rows = expected.map(({ state: s }) =>
      [s.q, s.stage, s.tag, s.changed, s.previous].join(' '),
    );
    const stimuli = events
      .map(
        ({ event, inputs: { rst_n, en, data } }) =>
          `#1 data=34'b${data}; rst_n=${rst_n}; en=${en}; #1 clk=${Number(event === 'edge')};
       #1 $display("%b %b %b %b %b",q,dut.stage,tag,changed,previous); #1 clk=0;`,
      )
      .join('\n');
    for (const [mod, param] of [
      [source, '#(.W(34))'],
      [flat, ''],
    ]) {
      const tb = `module tb;
        logic clk,rst_n,en; logic [2:35] data;
        wire [33:0] q; wire tag,changed,previous;
        edge_capture ${param} dut (.*);
        initial begin clk=0; rst_n=1;
          ${stimuli}
        end
      endmodule`;
      assert.deepEqual(icarus(cwd, mod, tb), rows);
    }
  }
});

for (const [top, kind, width, paths] of [
  ['toggle', 'sequential', 128, ['out']],
  ['toggle', 'sequential', 132, ['out']],
  ['duo', 'composition', 64, ['core.a.q', 'core.b.q']],
  ['duo', 'composition', 66, ['core.a.q', 'core.b.q']],
])
  test(`${top} W=${width} preserves all ${width * paths.length} state bits and the ${paths.length}-cycle response`, (t) => {
    const text = source(top);
    const { target, diagram, registers } = prepareDesign({
      kind,
      source: text,
      top,
      params: ['W=' + width],
      mode: 'packages',
    }).preview;
    assert.equal(registers, width * paths.length);
    assert.equal(diagram.components.length, (registers * 3) / 4);
    const { readback } = checkSequentialDiagram(target, diagram);
    const flat = emitSequential(readback);
    const { run, expected, events } = vectors(paths, width);
    for (const ir of [target, readback, readSequential(flat, { vector: true }).ir]) {
      const rows = run(ir);
      assert.deepEqual(rows, expected);
      checkResponse(events, rows, paths.length);
    }
    if (process.env.SCHEMATIC_TEST_HDL !== '1') return;
    const cwd = mkdtempSync(join(tmpdir(), 'wide-response-'));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    // Also observe each new word with the clock still low, before its rising edge.
    const stimuli = [],
      rows = [];
    for (const [i, event] of events.entries()) {
      if (event.inputs.rst_n) {
        stimuli.push({ event: 'hold', inputs: event.inputs });
        rows.push(expected[i - 1]);
      }
      stimuli.push(event);
      rows.push(expected[i]);
    }
    assert.deepEqual(simulate(cwd, text, top, width, paths, stimuli, false), rows);
    assert.deepEqual(simulate(cwd, flat, top, width, paths, stimuli, true), rows);
  });

for (const [top, text, paths, widths] of [
  ['tower', tower, leaves, [8, 12, 16, 24, 32, 33]],
  ['rack', rack, stages, [4, 8, 12, 16]],
])
  for (const width of widths)
    test(`${top} W=${width} preserves each leaf across reversed ranges and asynchronous reset`, (t) => {
      const spec = {
        kind: 'composition',
        source: text,
        top,
        params: ['W=' + width],
        mode: 'packages',
      };
      const { target, diagram, instances, registers, gates } = prepareDesign(spec).preview;
      assert.equal(registers, paths.length * width);
      assert.equal(gates, registers);
      assert.equal(diagram.components.length, (registers * 3) / 4);
      assert.deepEqual(
        instances.filter((i) => i.module === 'stage').map((i) => i.path + '.q'),
        paths.map((p) => top + '.' + p),
      );
      assert.deepEqual(
        instances.filter((i) => i.path.split('.').length === 2).flatMap((i) => i.state),
        target.core.registers.map((r) => r.name),
      );
      const { run, expected, events } = vectors(paths, width);
      const flat = emitSequential(target);
      assert.deepEqual(run(target), expected);
      checkResponse(events, expected, paths.length);
      assert.deepEqual(run(readSequential(flat, { vector: true }).ir), expected);
      if (process.env.SCHEMATIC_TEST_HDL === '1') {
        const cwd = mkdtempSync(join(tmpdir(), 'wide-nested-'));
        t.after(() => rmSync(cwd, { recursive: true, force: true }));
        assert.deepEqual(simulate(cwd, text, top, width, paths, events, false), expected);
        assert.deepEqual(simulate(cwd, flat, top, width, paths, events, true), expected);
      }
      const chip = diagram.components.filter((c) => c.value === 'SN74HC74N').at(-1);
      assert.equal(chip.terminals[12], 'D' + registers);
      chip.terminals[12] = chip.terminals[2];
      assert.throws(() => prepareDesign(spec, diagram));
    });

for (const [variant, fixture] of [
  [
    'original',
    () =>
      prepareDesign({
        kind: 'composition',
        source: tower,
        top: 'tower',
        params: ['W=8'],
        mode: 'packages',
      }),
  ],
  ['rotated', rotatedFixture],
  ['selected', selectedFixture],
])
  test(`tower W=8 ${variant} wiring tracks every register and out[6] on rise four`, (t) => {
    const { files } = fixture();
    const text = files['source.sv'];
    const { ir } = readSequentialHierarchy(text, { top: 'tower', parameters: { W: 8 } });
    const { readback } = checkSequentialDiagram(ir, JSON.parse(files['diagram.json']));
    const flat = emitSequential(readback);
    const banks = leaves.map((p) => p.replaceAll('.', '__'));
    const initial = Object.fromEntries(banks.map((b) => [b, '11111111']));
    const binary = (n) => n.toString(2).padStart(8, '0');
    const events = [],
      expected = [];
    let state = banks.map(() => 255);
    function sample(data, rst_n = 1) {
      events.push({ event: rst_n ? 'edge' : 'assert', inputs: { rst_n, data: binary(data) } });
      state = state.map((q, i) => {
        if (!rst_n) return 0;
        // Ascending d[1:3] occupies bits 6..4 of the preceding word.
        // All four selectors see the current top-level data[5].
        let d = i ? state[i - 1] : data;
        if (variant === 'rotated') d = (d & ~0x70) | ((d & 0x30) << 1) | ((d & 0x40) >> 2);
        if (variant === 'selected' && data & 0x20) d = (d & ~0x40) | ((d & 0x10) << 2);
        return q ^ d;
      });
      expected.push([...state, state.at(-1)].map(binary).join(' '));
    }
    for (let word = 0; word < 256; word++) {
      sample(word, 0);
      for (let i = 0; i < 4; i++) sample(word);
    }
    sample(0, 0);
    for (const word of [0x10, 0x30, 0x40, 0x20, 0xff, 0x55, 0xaa, 0x00]) sample(word);
    for (const target of [ir, readback, readSequential(flat, { vector: true }).ir]) {
      const history = runVectorTrace(target, { initial, events });
      const rows = history.map(({ state, outputs }) =>
        [...banks.map((b) => state[b]), outputs.out].join(' '),
      );
      assert.deepEqual(rows, expected);
      for (const word of [0x10, 0x30]) {
        const start = word * 5 + 1;
        const rises = history.slice(start, start + 4);
        const bit = variant !== 'original' && word === 0x30 ? '1' : '0';
        assert.equal(rises[0].state[banks[0]][1], bit);
        assert.deepEqual(
          rises.map((r) => r.outputs.out[1]),
          ['0', '0', '0', bit],
        );
      }
    }
    if (process.env.SCHEMATIC_TEST_HDL === '1') {
      const cwd = mkdtempSync(join(tmpdir(), 'tower-wiring-'));
      t.after(() => rmSync(cwd, { recursive: true, force: true }));
      assert.deepEqual(simulate(cwd, text, 'tower', 8, leaves, events, false), expected);
      assert.deepEqual(simulate(cwd, flat, 'tower', 8, leaves, events, true), expected);
    }
  });

const panelPaths = [
  'sticky.q',
  ...['main', 'fixed'].flatMap((prefix) => stages.map((path) => prefix + '.' + path)),
];

// The first child is a leaf. The two structural siblings instantiate the
// same source with different widths, and the last one omits the override.
for (const [width, pins, chips] of [
  [3, 57, 44],
  [12, 129, 98],
])
  test('five levels isolate explicit and default rack widths at W=' + width, (t) => {
    const spec = {
      kind: 'composition',
      source: panel,
      top: 'panel',
      params: ['W=' + width],
      mode: 'packages',
    };
    const { target, diagram, instances, registers, gates } = prepareDesign(spec).preview;
    const paths = panelPaths;
    const banks = paths.map((p) => p.replaceAll('.', '__'));
    assert.deepEqual(
      [registers, gates, diagram.components.length, instances.length],
      [pins, pins, chips, 31],
    );
    assert.deepEqual(
      instances.filter((i) => i.module === 'rack').map((i) => i.parameters.W),
      [width, 4],
    );
    assert.deepEqual(
      instances.filter((i) => i.module === 'stage').map((i) => i.path),
      paths.map((p) => 'panel.' + p.slice(0, -2)),
    );
    const main = vectors(stages, width);
    const binary = (n) => n.toString(2).padStart(4, '0');
    let sticky = 0,
      fixed = stages.map(() => 0);
    const events = [],
      expected = [];
    for (const [i, { event, inputs }] of main.events.entries()) {
      const aux = (i * 11 + 1) % 16,
        flag = i % 2;
      events.push({ event, inputs: { ...inputs, flag: String(flag), aux: binary(aux) } });
      sticky = inputs.rst_n ? sticky ^ flag : 0;
      fixed = fixed.map((v, j) => (inputs.rst_n ? v ^ (j ? fixed[j - 1] : aux) : 0));
      const states = main.expected[i].split(' ');
      const out = states.pop();
      expected.push(
        [sticky, ...states, ...fixed.map(binary), sticky, binary(fixed.at(-1)), out].join(' '),
      );
    }
    const initial = Object.fromEntries(
      banks.map((b, i) => [b, '0'.repeat(i === 0 ? 1 : i <= 8 ? width : 4)]),
    );
    const flat = emitSequential(target);
    for (const ir of [target, readSequential(flat, { vector: true }).ir]) {
      const actual = runVectorTrace(ir, { initial, events }).map(({ state, outputs }) =>
        [...banks.map((b) => state[b]), outputs.parity, outputs.check, outputs.out].join(' '),
      );
      assert.deepEqual(actual, expected);
      checkResponse(events, actual, 8);
      checkResponse(events, actual, 8, 'aux', -2);
      checkResponse(events, actual, 1, 'flag', -3);
    }
    assert.throws(() =>
      prepareDesign({ ...spec, source: panel.replace('rack fixed', 'rack #(.W(W)) fixed') }),
    );
    if (process.env.SCHEMATIC_TEST_HDL === '1') {
      const cwd = mkdtempSync(join(tmpdir(), 'panel-hdl-'));
      t.after(() => rmSync(cwd, { recursive: true, force: true }));
      for (const [text, emitted] of [
        [panel, false],
        [flat, true],
      ])
        assert.deepEqual(simulate(cwd, text, 'panel', width, paths, events, emitted), expected);
    }
  });

test('exchanging two four-bit inputs first affects the main output on rise eight', (t) => {
  const names = panelPaths.map((p) => p.replaceAll('.', '__'));
  const initial = Object.fromEntries(names.map((b, i) => [b, i ? '0000' : '0']));
  const cwd = mkdtempSync(join(tmpdir(), 'crossed-panel-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const crossed of [false, true]) {
    const text = crossed
      ? panel
          .replace('.data(data), .out(out)', '.data(aux), .out(out)')
          .replace('.data(aux), .out(check)', '.data(data), .out(check)')
      : panel;
    const { target, diagram, registers } = prepareDesign({
      kind: 'composition',
      source: text,
      top: 'panel',
      params: ['W=4'],
      mode: 'packages',
    }).preview;
    assert.equal(registers, 65);
    assert.equal(diagram.components.length, 50);
    const { readback } = checkSequentialDiagram(target, diagram);
    const flat = emitSequential(readback);
    const events = [];
    for (const aux of ['0000', '1000', '0100', '0010', '0001']) {
      const inputs = { flag: '0', data: '0000', aux, rst_n: 1 };
      events.push({ event: 'assert', inputs: { ...inputs, rst_n: 0 } });
      for (let i = 0; i < 8; i++) events.push({ event: 'edge', inputs });
    }
    const history = runVectorTrace(target, { initial, events });
    for (const [i, { state, outputs }] of history.entries()) {
      const word = events[i].inputs.aux;
      if (i % 9 === 1) assert.equal(state[names[1]], crossed ? word : '0000');
      const active = i % 9 === 8 ? word : '0000';
      assert.deepEqual(outputs, {
        parity: '0',
        out: crossed ? active : '0000',
        check: crossed ? '0000' : active,
      });
    }
    for (const ir of [readback, readSequential(flat, { vector: true }).ir])
      assert.deepEqual(runVectorTrace(ir, { initial, events }), history);
    if (process.env.SCHEMATIC_TEST_HDL === '1') {
      const rows = history.map(({ state, outputs }) =>
        [...names.map((n) => state[n]), outputs.parity, outputs.check, outputs.out].join(' '),
      );
      assert.deepEqual(simulate(cwd, text, 'panel', 4, panelPaths, events, false), rows);
      assert.deepEqual(simulate(cwd, flat, 'panel', 4, panelPaths, events, true), rows);
    }
  }
});

test('the next widths still elaborate but exceed the 100-package drawing limit', () => {
  for (const [top, source, width] of [
    ['tower', tower, 34],
    ['rack', rack, 17],
    ['panel', panel, 13],
  ]) {
    const spec = { kind: 'composition', source, top, params: ['W=' + width] };
    const { preview } = prepareDesign({ ...spec, mode: 'ir' });
    assert.equal(preview.diagram, null);
    assert.ok(preview.registers > 132);
    assert.throws(() => prepareDesign({ ...spec, mode: 'packages' }), /超过 100 个器件/);
  }
});

test('the bypass changes the output on rise four and violates the eight-edge response', (t) => {
  const events = [
    { event: 'assert', inputs: { rst_n: 0, data: '0000' } },
    ...Array.from({ length: 8 }, () => ({ event: 'edge', inputs: { rst_n: 1, data: '1000' } })),
  ];
  const names = stages.map((path) => path.replaceAll('.', '__'));
  const initial = Object.fromEntries(names.map((n) => [n, '0000']));
  for (const [text, bypass] of [
    [rack, false],
    [rack.replace('.data(link)', '.data(data)'), true],
  ]) {
    const { ir } = readSequentialHierarchy(text, { top: 'rack', parameters: { W: 4 } });
    const history = runVectorTrace(ir, { initial, events });
    const outputs = history.slice(1).map((row) => row.outputs.out);
    assert.deepEqual(
      outputs,
      bypass
        ? ['0000', '0000', '0000', '1000', '1000', '1000', '1000', '0000']
        : [...Array(7).fill('0000'), '1000'],
    );
    assert.equal(history[1].state[names[4]], bypass ? '1000' : '0000');
    if (process.env.SCHEMATIC_TEST_HDL === '1') {
      const cwd = mkdtempSync(join(tmpdir(), 'counterexample-'));
      t.after(() => rmSync(cwd, { recursive: true, force: true }));
      const rows = history.map(({ state, outputs }) =>
        [...names.map((n) => state[n]), outputs.out].join(' '),
      );
      assert.deepEqual(simulate(cwd, text, 'rack', 4, stages, events, false), rows);
      assert.deepEqual(simulate(cwd, emitSequential(ir), 'rack', 4, stages, events, true), rows);
    }
  }
});

test('bypassing the first tower changes a hidden bank before the output', () => {
  const { run, expected } = vectors(stages, 4);
  const { ir } = readSequentialHierarchy(rack.replace('.data(link)', '.data(data)'), {
    top: 'rack',
    parameters: { W: 4 },
  });
  const changed = run(ir);
  assert.equal(
    changed.findIndex((s, i) => s !== expected[i]),
    2,
  );
  const out = (s) => s.split(' ').at(-1);
  assert.equal(
    changed.findIndex((s, i) => out(s) !== out(expected[i])),
    5,
  );
  assert.equal(out(changed[5]), '0001');
  assert.equal(out(expected[5]), '0000');
});
