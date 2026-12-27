import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { prepare } from '../../formal/lean/composition/candidate.mjs';
import { readSequentialHierarchy } from '../../packages/hdl/sequential-hierarchy.js';
import { readSequential } from '../../packages/hdl/sequential.js';
import { runVectorTrace } from '../../packages/logic/sequential-vector.js';

const path = (name) =>
  fileURLToPath(new URL('../../docs/evidence/hdl/nested/' + name, import.meta.url));
const source = readFileSync(path('tower.sv'), 'utf8');
const tower = (s = source, W = 2) =>
  readSequentialHierarchy(s, { top: 'tower', parameters: { W } });
const banks = ['lo__a__q', 'lo__b__q', 'hi__a__q', 'hi__b__q'];
const fill = (value) => Object.fromEntries(banks.map((b) => [b, value]));

test('local paths, inherited parameter overrides, reset and leaf state ranges', () => {
  const { instances: rows, ir } = tower(source, 3);
  assert.deepEqual(
    rows.map((r) => r.path),
    ['tower.lo', 'tower.lo.a', 'tower.lo.b', 'tower.hi', 'tower.hi.a', 'tower.hi.b'],
  );
  assert.deepEqual(
    rows.map((r) => r.parameters),
    [{ HI: 2 }, { N: 3 }, { N: 3 }, { HI: 2 }, { N: 3 }, { N: 3 }],
  );
  assert.deepEqual(rows[4].connections, { clk: 'c', rst_n: 'r', d: 'x', q: 'mid' });
  assert.deepEqual(rows[3].connections, { c: 'clk', r: 'rst_n', x: 'mid', y: 'out' });
  for (const i of [0, 3])
    assert.deepEqual(rows[i].state, rows[i + 1].state.concat(rows[i + 2].state));
  assert.deepEqual(
    rows[0].state.concat(rows[3].state),
    ir.core.registers.map((r) => r.name),
  );
  assert.deepEqual(
    ir.state.map((g) => g.name),
    banks,
  );
  assert.deepEqual(ir.core.reset, { name: 'rst_n', active: 0, kind: 'async' });
  const reversed = tower(
    source
      .replace('posedge clk or negedge rst_n', 'negedge clk')
      .replace('if (!rst_n)', 'if (rst_n)'),
  ).ir;
  assert.deepEqual(reversed.core.clock, { name: 'clk', edge: 'negedge' });
  assert.deepEqual(reversed.core.reset, { name: 'rst_n', active: 1, kind: 'sync' });
});

test('unrelated specializations and mixed leaves may share a recursive wrapper', () => {
  const defs = source.split('module tower')[0];
  const split =
    defs +
    `
 module split (input logic clk,rst_n,d,input logic [1:0] data,output logic [1:0] out,output logic q);
   logic mid;
   pair #(.HI(1)) wide (.c(clk),.r(rst_n),.x(data),.y(out));
   pair #(.HI(0)) narrow (.c(clk),.r(rst_n),.x(mid),.y(q));
   stage first (.clk(clk),.rst_n(rst_n),.d(d),.q(mid));
 endmodule
 module host (input logic c,r,x,input logic [1:0] y,output logic [1:0] z,output logic o);
   split u (.clk(c),.rst_n(r),.d(x),.data(y),.out(z),.q(o));
 endmodule`;
  const { ir, instances } = readSequentialHierarchy(split, { top: 'host' });
  assert.deepEqual(
    instances.slice(1).map((i) => i.state.length),
    [4, 2, 2, 2, 1, 1, 1],
  );
  assert.equal(instances[5].path, 'host.u.narrow.a');
  assert.deepEqual(
    ir.state.map((g) => g.name),
    ['u__wide__a__q', 'u__wide__b__q', 'u__narrow__a__q', 'u__narrow__b__q', 'u__first__q'],
  );
});

test('rejects cross-level capture, shadowed state, control reuse and cycles', () => {
  const reject = (a, b, re, w) => assert.throws(() => tower(source.replace(a, b), w), re);
  reject('.clk(c)', '.clk(r)', /common clock/);
  reject('.d(mid)', '.d(c)', /common clock/, 1);
  reject('.c(clk)', '.c(rst_n)', /common clock/);
  reject('.N(HI+1)', '.N(HI+2)', { instancePath: 'tower.lo.a' });
  reject('.d(mid)', '.d(other)', /unbound port/);
  reject('.q(y)', '.q(mid)', /multiple drivers/);
  reject('stage #(.N(HI+1)) a', 'tower a', /recursive/);
  reject('logic [W-1:0] mid;', 'logic [W-1:0] mid,lo__a__q;', /private register/);
  const loop = source
    .replace('output logic [N-1:0] q);', 'output logic [N-1:0] q); logic [N-1:0] tmp; assign q=d;')
    .replace("q <= '0", "tmp <= '0")
    .replace('q <= d ^ q', 'tmp <= d ^ tmp')
    .replace('.x(data)', '.x(out)');
  assert.throws(() => tower(loop), /alias cycle/);
  assert.throws(() => tower(loop.replace('q=d', 'q=~d')), { code: 'COMBINATIONAL_CYCLE' });
});

test('module scan rejects the 129th distinct definition before expanding the design', () => {
  const definitions = Array.from(
    { length: 129 },
    (_, i) => 'module U' + i + ' (input logic d,output logic q); endmodule',
  ).join('\n');
  assert.throws(
    () => readSequentialHierarchy(definitions, { top: 'U0' }),
    /module definition limit/,
  );
});

test('global instance and depth limits apply across nested modules', () => {
  const prefix = source.split('module pair')[0];
  const wrappers = Array.from(
    { length: 17 },
    (_, i) => `module L${i}(input logic clk,rst_n,d,output logic q);
 ${i === 16 ? 'stage' : 'L' + (i + 1)} u (.clk(clk),.rst_n(rst_n),.d(d),.q(q)); endmodule\n`,
  );
  assert.throws(
    () => readSequentialHierarchy(prefix + wrappers.join(''), { top: 'L0' }),
    /instance budget/,
  );
  const lanes = Array.from({ length: 44 }, (_, i) => 'out' + i);
  const many =
    source.split('module tower')[0] +
    `module many(input logic c,r,d, output logic ${lanes.join(',')});
 ${lanes.map((o, i) => 'pair u' + i + ' (.c(c),.r(r),.x(d),.y(' + o + '));').join('\n')} endmodule`;
  assert.throws(() => readSequentialHierarchy(many, { top: 'many' }), /instance budget/);
});

function simulate(cwd, source, W, flat) {
  const opts = { cwd, encoding: 'utf8', timeout: 30000 };
  const base = process.env.IVERILOG_BASE;
  execFileSync(
    'iverilog',
    [
      ...(base ? ['-B', base] : []),
      '-g2012',
      '-s',
      'tb',
      '-Ptb.W=' + W,
      ...(flat ? ['-DFLAT'] : []),
      '-o',
      'sim.vvp',
      source,
      path('tb.sv'),
    ],
    opts,
  );
  return execFileSync('vvp', ['sim.vvp'], opts).trim().split(/\r?\n/);
}

for (const W of [1, 2, 3])
  test('tower W=' + W + ' preserves each internal register and output at every event', (t) => {
    const cwd = mkdtempSync(join(tmpdir(), 'nested-test-'));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const dir = join(cwd, 'out');
    const opts = {
      top: 'tower',
      check: path('tower.sv'),
      param: ['W=' + W],
      emitted: join(dir, 'emitted.sv'),
    };
    const { files, summary } = prepare(opts, dir);
    assert.deepEqual(prepare({ ...opts, ir: join(dir, 'sequential.json') }), { files, summary });
    const binary = (n) => n.toString(2).padStart(W, '0');
    const events = [],
      expected = [];
    for (let a = 0; a < 2 ** W; a++)
      for (let b = 0; b < 2 ** W; b++) {
        let q = [0, 0, 0, 0];
        const sample = (event, rst_n, n) => {
          events.push({ event, inputs: { rst_n, data: binary(n) } });
          if (rst_n) q = q.map((v, i) => v ^ (i ? q[i - 1] : n));
          expected.push([...q, q[3]].map(binary).join(' '));
        };
        sample('assert', 0, 0);
        sample('edge', 0, 0);
        for (const n of [a, b, 0, 0, 0, 0]) sample('edge', 1, n);
      }
    for (const ir of [
      JSON.parse(files['sequential.json']),
      readSequential(files['emitted.sv'], { vector: true }).ir,
    ]) {
      const trace = runVectorTrace(ir, { events, initial: fill(binary(1)) });
      assert.deepEqual(
        trace.map(({ state, outputs }) => [...banks.map((k) => state[k]), outputs.out].join(' ')),
        expected,
      );
    }
    if (process.env.SCHEMATIC_TEST_HDL === '1') {
      assert.deepEqual(simulate(cwd, opts.check, W, false), expected);
      assert.deepEqual(simulate(cwd, opts.emitted, W, true), expected);
    }
    if (W === 2) {
      const hashes = Object.fromEntries(
        Object.entries(files).map(([k, v]) => [k, createHash('sha256').update(v).digest('hex')]),
      );
      const report = JSON.parse(readFileSync(path('report.json'), 'utf8'));
      assert.deepEqual(report.receipts, [{ ...summary, hashes }]);
      assert.deepEqual(report.axioms, []);
      assert.ok(report.goals.includes('NestedEmission.correct'));
      const { data, target, actual, expected: good } = report.negativeChecks.counterexample;
      const run = (ir) =>
        runVectorTrace(ir, {
          initial: fill('00'),
          events: data.map((value) => ({ event: 'edge', inputs: { rst_n: 1, data: value } })),
        }).map((r) => r.outputs.out);
      const ir = JSON.parse(files['sequential.json']);
      assert.deepEqual(run(ir), good);
      ir.core.logic.ports.find((p) => p.name === target).source = 'data_1';
      assert.deepEqual(run(ir), actual);
      assert.equal(actual[0], good[0]);
      assert.notEqual(actual[1], good[1]);
    }
  });
