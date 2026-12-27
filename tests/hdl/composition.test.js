import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { prepare } from '../../formal/lean/composition/candidate.mjs';
import { readSequentialHierarchy } from '../../packages/hdl/sequential-hierarchy.js';
import { readSequential } from '../../packages/hdl/sequential.js';
import { runVectorTrace } from '../../packages/logic/sequential-vector.js';

const path = (name) =>
  fileURLToPath(new URL('../../docs/evidence/hdl/composition/' + name, import.meta.url));
const read = (name) => readFileSync(name, 'utf8');
const source = read(path('pipeline.sv'));
const pipeline = (text = source, W = 2) =>
  readSequentialHierarchy(text, { top: 'pipeline', parameters: { W } });
function temp(t) {
  const d = mkdtempSync(join(tmpdir(), 'compose-test-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  return d;
}

test('the top and each specialized instance own independent bit paths', () => {
  const { ir, instances, parameters } = pipeline(source, 3);
  assert.deepEqual(parameters, { W: 3 });
  assert.deepEqual(
    instances.map((i) => i.path),
    ['pipeline.first', 'pipeline.second'],
  );
  assert.deepEqual(
    instances.map((i) => i.parameters),
    [{ N: 3 }, { N: 3 }],
  );
  assert.deepEqual(instances[1].connections, { clk: 'clk', rst_n: 'rst_n', d: 'mid', q: 'out' });
  assert.deepEqual(
    instances.flatMap((i) => i.state),
    ir.core.registers.map((r) => r.name),
  );
  assert.deepEqual(ir.core.portOrder, [
    'clk',
    'rst_n',
    'data_2',
    'data_1',
    'data_0',
    'out_2',
    'out_1',
    'out_0',
  ]);
  assert.deepEqual(
    ir.state.map((s) => s.name),
    ['first__q', 'second__q'],
  );
  assert.deepEqual(
    ir.core.registers.slice(0, 3).map((r) => r.name),
    ['first__q_2', 'first__q_1', 'first__q_0'],
  );
  const reversed = source.replace(/(  stage .*\n)(  stage .*\n)/, '$2$1');
  const back = pipeline(reversed).ir;
  assert.deepEqual(
    back.state.map((s) => s.name),
    ['second__q', 'first__q'],
  );
  const events = [{ event: 'edge', inputs: { data: '10', rst_n: 1 } }];
  for (const machine of [pipeline().ir, back]) {
    const initial = { first__q: '01', second__q: '10' };
    assert.deepEqual(runVectorTrace(machine, { initial, events }), [
      { state: { first__q: '11', second__q: '11' }, outputs: { out: '11' } },
    ]);
  }
});

test('rejects duplicate drivers, register aliases, hidden control data and mixed clocks', () => {
  const reject = (from, to, re) => assert.throws(() => pipeline(source.replace(from, to)), re);
  reject('first (', 'second (', /duplicate name/);
  reject('second (', 'first__q (', /duplicate name/);
  reject('.q(out)', '.q(mid)', /multiple drivers/);
  reject('.q(out)', '.q(data)', /cannot drive input/);
  reject('.d(mid)', '.d(implicit)', /unbound port/);
  reject('.d(mid)', '.d(clk)', /width mismatch/);
  reject('.d(mid)', '.q(mid)', /duplicate binding/);
  reject('stage #(.N(W)) second', 'stage #(.N(W+1)) second', /width mismatch/);
  reject('stage #(.N(W)) second', 'stage #(.N(W),.N(2)) second', /duplicate binding/);
  reject('stage #(.N(W)) second', 'pipeline #(.N(W)) second', /recursive/);
  reject('stage #(.N(W)) second', 'unknown #(.N(W)) second', /unknown/);
  reject('.clk(clk)', '.clk(rst_n)', /common clock/);
  reject('if (!rst_n)', 'if (rst_n)', /inconsistent reset/);
  reject('output logic [W-1:0] out', 'output logic [W-1:0] out, floating', /undriven/);
  reject('data, output', 'data, input logic data_0, output', /ambiguous|duplicate|expected/);
  assert.throws(() => pipeline(source.replace('.d(mid)', '.d(clk)'), 1), /common clock/);
  const feedback = read(path('exchange.sv'));
  for (const mod of [
    feedback.replace('negedge', 'posedge'),
    feedback.replace('if (rst)', 'if (!rst)'),
    feedback.replace('negedge clk', 'negedge clk or posedge rst'),
  ])
    assert.throws(() => readSequentialHierarchy(mod, { top: 'exchange' }), /common clock/);
  assert.throws(
    () => readSequentialHierarchy(source, { top: 'pipeline', parameters: { N: 2 } }),
    /unknown parameter/,
  );
  assert.throws(() => pipeline(source, 0), /0\.\.65535/);
  assert.throws(() => pipeline(source, 257), /width exceeds/);
  assert.throws(() => pipeline(source + source), /duplicate module/);
});

test('a combinational loop remains an error even when every instance has private state', () => {
  const leaf = source
    .replace('output logic [N-1:0] q);', 'output logic [N-1:0] q); logic [N-1:0] x; assign q = d;')
    .replace("q <= '0", "x <= '0")
    .replace('q <= d ^ q', 'x <= d ^ x')
    .replace('.d(data)', '.d(out)');
  assert.throws(() => pipeline(leaf), /alias cycle/);
  assert.throws(() => pipeline(leaf.replace('q = d', 'q = ~d')), { code: 'COMBINATIONAL_CYCLE' });
});

function simulate(cwd, file, top, W, flat) {
  const options = { cwd, encoding: 'utf8', timeout: 30000 };
  const base = process.env.IVERILOG_BASE;
  const tb = top === 'pipeline' ? 'tb' : 'tb_exchange';
  execFileSync(
    'iverilog',
    [
      ...(base ? ['-B', base] : []),
      '-g2012',
      '-s',
      tb,
      '-P' + tb + '.W=' + W,
      ...(flat ? ['-DFLAT'] : []),
      '-o',
      'sim.vvp',
      file,
      path('tb.sv'),
    ],
    options,
  );
  return execFileSync('vvp', ['sim.vvp'], options).trim().split(/\r?\n/);
}

function vectors(top, W) {
  const binary = (n) => n.toString(2).padStart(W, '0');
  const events = [],
    expected = [];
  const row = (event, inputs, a, b) => {
    events.push({ event, inputs });
    expected.push(binary(a) + ' ' + binary(b));
  };
  if (top === 'pipeline') {
    for (let a = 0; a < 2 ** W; a++)
      for (let b = 0; b < 2 ** W; b++) {
        row('assert', { rst_n: 0, data: binary(a) }, 0, 0);
        row('edge', { rst_n: 0, data: binary(a) }, 0, 0);
        row('edge', { rst_n: 1, data: binary(a) }, a, 0);
        row('edge', { rst_n: 1, data: binary(b) }, a ^ b, a);
      }
    return {
      initial: { first__q: binary(1), second__q: binary(1) },
      events,
      expected,
      simulated: expected,
    };
  }
  const simulated = [];
  for (let mask = 0; mask < 16; mask++) {
    let a = 0,
      b = 2 ** W - 1;
    row('edge', { reset: 1, en: 0 }, a, b);
    simulated.push(expected.at(-1));
    for (let bit = 0; bit < 4; bit++) {
      const en = (mask >> bit) & 1;
      simulated.push(expected.at(-1));
      [a, b] = [en ? b : a, a];
      row('edge', { reset: 0, en }, a, b);
      simulated.push(expected.at(-1));
    }
  }
  return {
    initial: { left_lane__history: binary(1), right_lane__q: binary(0) },
    events,
    expected,
    simulated,
  };
}

for (const top of ['pipeline', 'exchange'])
  for (const W of [1, 2, 3])
    test(
      top +
        ' W=' +
        W +
        ' preserves reset, simultaneous state updates and feedback through emitted SV',
      (t) => {
        const cwd = temp(t),
          dir = join(cwd, 'output');
        const opts = {
          top,
          check: path(top + '.sv'),
          param: ['W=' + W],
          emitted: join(dir, 'emitted.sv'),
        };
        const { files, summary } = prepare(opts, dir);
        const prior = prepare({ ...opts, ir: join(dir, 'sequential.json') });
        assert.deepEqual(prior, { files, summary });
        if (W === 2) {
          const hashes = Object.fromEntries(
            Object.entries(files).map(([k, v]) => [
              k,
              createHash('sha256').update(v).digest('hex'),
            ]),
          );
          const record = JSON.parse(read(path('report.json'))).receipts.find(
            (r) => r.module === top,
          );
          assert.deepEqual(record, { ...summary, hashes });
        }
        const { events, initial, expected, simulated } = vectors(top, W);
        const flat = readSequential(files['emitted.sv'], { vector: true }).ir;
        for (const ir of [JSON.parse(files['sequential.json']), flat]) {
          const trace = runVectorTrace(ir, { initial, events });
          const rows = trace.map(({ state, outputs }) =>
            top === 'pipeline' ? state.first__q + ' ' + outputs.out : outputs.a + ' ' + outputs.b,
          );
          assert.deepEqual(rows, expected);
        }
        if (process.env.SCHEMATIC_TEST_HDL === '1') {
          assert.deepEqual(simulate(cwd, opts.check, top, W, false), simulated);
          assert.deepEqual(simulate(cwd, opts.emitted, top, W, true), simulated);
        }
      },
    );

test('a supplied IR is checked verbatim, including companion files and source bytes', (t) => {
  const cwd = temp(t);
  const check = join(cwd, '用户.sv');
  writeFileSync(check, '// 输入\n' + source);
  const opts = { check, top: 'pipeline' };
  const dir = join(cwd, 'out'),
    ir = join(dir, 'sequential.json');
  const { files } = prepare(opts, dir);
  assert.equal(files['source.sv'], read(check));
  const wrong = JSON.parse(files['sequential.json']);
  wrong.core.clock.edge = 'negedge';
  writeFileSync(ir, JSON.stringify(wrong));
  assert.equal(prepare({ ...opts, ir }).files['sequential.json'], read(ir));
  assert.throws(() => prepare({ ...opts, ir, emitted: '' }));
  writeFileSync(join(dir, 'parameters.json'), '{"W":2,"W":3}');
  assert.throws(() => prepare({ ...opts, ir }), /Invalid or oversized JSON/);
  assert.throws(() => prepare({ ...opts, ir, param: ['W=1', 'W=2'] }), /repeated/);
  writeFileSync(check, Buffer.from([255]));
  assert.throws(() => prepare({ ...opts, ir }), /encoded data|utf-8/i);
});

test('a three-instance file with permuted ports binds its actual flat output and specialization', (t) => {
  const dir = join(temp(t), 'chain');
  const opts = { check: path('triple.sv'), top: 'top', emitted: join(dir, 'emitted.sv') };
  const { files, summary } = prepare(opts, dir);
  assert.deepEqual(summary.paths, ['top.c', 'top.a', 'top.b']);
  assert.deepEqual(summary.clock, { name: 'clk', edge: 'negedge' });
  assert.deepEqual(summary.reset, { name: 'rst', active: 1, kind: 'async' });
  const hashes = Object.fromEntries(
    Object.entries(files).map(([name, text]) => [
      name,
      createHash('sha256').update(text).digest('hex'),
    ]),
  );
  const record = JSON.parse(read(path('triple.json')));
  const base = JSON.parse(read(path('report.json')));
  for (const key of ['version', 'goals', 'axioms', 'hashes'])
    assert.deepEqual(record[key], base[key]);
  assert.deepEqual(record.receipts, [{ ...summary, hashes }]);
  const ir = JSON.parse(files['sequential.json']);
  assert.deepEqual(ir.core.portOrder, ['result_0', 'value_0', 'gate', 'clk', 'rst']);
  const initial = { c__o: '0', a__o: '0', b__o: '0' };
  const events = [
    { event: 'assert', inputs: { rst: 1, value: '0', gate: 0 } },
    ...[1, 1, 0, 1].map((gate) => ({ event: 'edge', inputs: { rst: 0, value: '0', gate } })),
  ];
  for (const machine of [ir, readSequential(files['emitted.sv'], { vector: true }).ir]) {
    const rows = runVectorTrace(machine, { events, initial });
    assert.deepEqual(
      rows.map((x) => x.outputs.result),
      ['1', '1', '1', '1', '0'],
    );
  }
});
