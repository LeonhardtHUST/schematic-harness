import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareLogic } from '../../packages/equivalence/index.js';
import { readVerilog } from '../../packages/hdl/read-verilog.js';
import { evaluateLogic, topologicalNodes } from '../../packages/logic/index.js';
import { emissionSchedule, optimizeLogic, planSwaps } from '../../packages/logic/schedule.js';

const fixture = fileURLToPath(
  new URL('../../docs/evidence/hdl/schedule/shuffle.v', import.meta.url),
);
const cli = fileURLToPath(new URL('../../scripts/hdl-optimize.mjs', import.meta.url));
const sample = readVerilog(readFileSync(fixture, 'utf8')).logic;

function context(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'schedule-test-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const run = (...args) =>
    execFileSync(process.execPath, [cli, ...args], {
      cwd,
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: 30000,
    });
  return { cwd, run };
}

function replay(nodes, moves) {
  const data = nodes.slice();
  for (const i of moves) {
    const a = data[i],
      b = data[i + 1];
    assert.notEqual(a.id, b.id);
    assert.ok(!a.args.includes(b.id) && !b.args.includes(a.id));
    data[i] = b;
    data[i + 1] = a;
  }
  return data;
}

function vector(n) {
  const A = (n >> 1) & 1,
    B = (n >> 2) & 1,
    C = n & 1;
  return { inputs: { B, A, C }, outputs: { Z: 1 - (B & (A | C)), Y: A ^ B, W: A & C } };
}

test('adjacent exchange rejects both dependence directions, duplicate writes and changed operands', () => {
  const [a, b, c] = sample.nodes;
  assert.deepEqual(planSwaps([a, b], [b, a]), [0]);
  assert.throws(() => planSwaps([b, c], [c, b]), /Dependent/);
  assert.throws(() => planSwaps([c, b], [b, c]), /Dependent/);
  assert.throws(() => planSwaps([a, a], [a, a]), /size/);
  assert.throws(() => planSwaps([a, b], [a, a]), /permutation/);
  assert.throws(() => planSwaps([a, b], [a, c]), /permutation/);
  assert.throws(() => planSwaps([a], [{ ...a, args: a.args.toReversed() }]), /changed/);
  assert.throws(() => planSwaps([a], [{ ...a, op: 'xor' }]), /changed/);
  const wide = Array.from({ length: 100 }, (_, i) => ({ id: 'n' + i, op: 'zero', args: [] }));
  assert.throws(() => planSwaps(wide, wide.toReversed()), /budget/);
});

test('every permutation of four independent instructions is reachable by checked exchanges', () => {
  const nodes = Array.from({ length: 4 }, (_, i) => ({ id: 'x' + i, op: 'not', args: ['in'] }));
  function* permutations(items) {
    if (!items.length) yield [];
    for (const x of items)
      for (const rest of permutations(items.filter((y) => x !== y))) yield [x, ...rest];
  }
  let count = 0;
  for (const order of permutations(nodes)) {
    assert.deepEqual(replay(nodes, planSwaps(nodes, order)), order);
    count++;
  }
  assert.equal(count, 24);
});

test('composition follows the original graph, including delayed pair, shared input and dead suffix', () => {
  const graph = structuredClone(sample);
  graph.nodes.reverse();
  const bundle = optimizeLogic(graph);
  const { original, fusion, lowering, pre, mid } = bundle;
  assert.deepEqual(original, sample);
  assert.deepEqual(graph.nodes, sample.nodes.toReversed());
  assert.deepEqual(bundle, optimizeLogic(sample));
  assert.deepEqual(pre, [2, 3]);
  assert.deepEqual(mid, [1, 2]);
  assert.deepEqual(replay(original.nodes, pre), fusion.source.nodes);
  assert.deepEqual(replay(fusion.target.nodes, mid), lowering.source.nodes);
  assert.deepEqual(fusion.witness, [{ removed: 'aa', kept: 'z' }]);
  assert.deepEqual(lowering.witness, [{ id: 'b', wires: ['b_nand1', 'b_nand2', 'b_nand3'] }]);
  assert.equal(lowering.target.nodes.filter((n) => n.op === 'xor').length, 0);
  for (const candidate of [
    original,
    fusion.source,
    fusion.target,
    lowering.source,
    lowering.target,
  ])
    for (let i = 0; i < 8; i++) {
      const { inputs, outputs } = vector(i);
      assert.deepEqual(evaluateLogic(candidate, inputs), outputs);
    }
  lowering.target.nodes[0].args.reverse();
  assert.deepEqual(original, sample);
  assert.deepEqual(fusion.target.nodes[0].args, ['A', 'C']);
});

test('optimization CLI binds ordered ports, recovered internal names, live writes and dead suffix', (t) => {
  const { cwd, run } = context(t);
  assert.deepEqual(JSON.parse(run(fixture, 'out')), {
    status: 'PASS',
    checked: 8,
    swaps: [2, 2, 2],
    fused: 1,
    xor: 1,
    omitted: 1,
  });
  const data = (file) => readFileSync(join(cwd, 'out', file), 'utf8');
  const plan = JSON.parse(data('schedule.json'));
  const actual = readVerilog(data('structural.v')).logic;
  const target = JSON.parse(data('lowering.json')).target;
  assert.deepEqual(plan.original, sample);
  assert.deepEqual(plan.readback, actual);
  assert.deepEqual(
    actual.ports.map((p) => p.name),
    ['B', 'A', 'C', 'Z', 'Y', 'W'],
  );
  assert.deepEqual(plan.names[0], ['$expr5', '_$expr5']);
  const emitted = {
    nodes: Object.fromEntries(plan.names.map(([id, name]) => [id, { name }])),
    omittedNodeIds: ['spare'],
  };
  assert.deepEqual(plan, {
    original: sample,
    pre: [2, 3],
    mid: [1, 2],
    ...emissionSchedule(target, emitted, actual),
  });
  const sorted = replay(target.nodes, plan.post);
  assert.deepEqual(sorted.at(-1), target.nodes[plan.dead[0]]);
  assert.equal(sorted.at(-1).id, 'spare');
  const bad = structuredClone(actual);
  bad.nodes.find((n) => n.id === 'z').args[0] = 'A';
  assert.throws(() => emissionSchedule(target, emitted, bad), /changed/);
  assert.equal(compareLogic(sample, bad).status, 'FAIL');
  assert.throws(
    () => emissionSchedule(target, { ...emitted, omittedNodeIds: ['x'] }, actual),
    /permutation/,
  );
  assert.throws(
    () => emissionSchedule(target, emitted, { ...actual, ports: actual.ports.toReversed() }),
    /interface/,
  );
  assert.throws(() => run(fixture, 'out'), /EEXIST/);
});

test('alias-only passthrough and a single dead XOR round trip without manufactured observations', (t) => {
  const { cwd, run } = context(t);
  for (const dead of [false, true]) {
    const file = join(cwd, 'test.v');
    writeFileSync(
      file,
      'module pass(input y,x,output z,o); ' +
        (dead ? 'wire n; xor(n,x,y); ' : '') +
        'assign z=x; assign o=x; endmodule',
    );
    const out = 'test-' + dead;
    const result = JSON.parse(run(file, out));
    assert.equal(result.status, 'PASS');
    assert.equal(result.xor, +dead);
    assert.equal(result.omitted, dead ? 4 : 0);
    const rb = readVerilog(readFileSync(join(cwd, out, 'structural.v'), 'utf8')).logic;
    assert.deepEqual(topologicalNodes(rb), []);
    assert.deepEqual(evaluateLogic(rb, { x: 1, y: 0 }), { z: 1, o: 1 });
  }
});

test('an over-budget comparison leaves no output directory', (t) => {
  const { cwd, run } = context(t);
  const file = join(cwd, 'large.v');
  const inputs = Array.from({ length: 17 }, (_, i) => 'i' + i);
  writeFileSync(
    file,
    'module many(input ' + inputs.join(',') + ',output y); assign y=i0; endmodule',
  );
  assert.throws(
    () => run(file, 'large'),
    (e) => e.status === 2 && JSON.parse(e.stdout).status === 'UNKNOWN',
  );
  assert.throws(() => readFileSync(join(cwd, 'large', 'comparison.json')), /ENOENT/);
});

function overBudget(t, source, message) {
  const { cwd, run } = context(t);
  writeFileSync(join(cwd, 'test.v'), source);
  assert.throws(
    () => run('test.v', 'out'),
    (err) => {
      assert.equal(err.status, 2);
      const result = JSON.parse(err.stdout);
      assert.equal(result.status, 'UNKNOWN');
      assert.equal(result.reason, 'BUDGET_EXCEEDED');
      assert.match(result.detail, message);
      return true;
    },
  );
  assert.equal(existsSync(join(cwd, 'out')), false);
}

test('limits input bytes and long identifiers before aliases can amplify them', (t) => {
  const word = 'a'.repeat(10000);
  const long =
    'module m(input ' +
    word +
    ',output y); wire x=' +
    word +
    '; assign y=' +
    Array(201).fill('x').join(' ^ ') +
    '; endmodule';
  overBudget(t, long, /identifier too long/);
  assert.throws(() => optimizeLogic(readVerilog(long).logic), /identifier too long/);
  overBudget(
    t,
    'module m(input a,output y); wire ' + word + '=a; assign y=a; endmodule',
    /identifier too long/,
  );
  overBudget(
    t,
    '// ' + '图'.repeat(350000) + '\nmodule m(input a,output y); assign y=a; endmodule',
    /1 MiB/,
  );
});

test('counts every repeated operand and generated XOR temporary before cloning', (t) => {
  const word = 'a'.repeat(128);
  const source = (count, op) =>
    'module m(input ' +
    word +
    ', output y); wire x=' +
    word +
    '; assign y=' +
    Array(count).fill('x').join(op) +
    '; endmodule';
  overBudget(t, source(2001, '&'), /expanded identifier bytes/);
  overBudget(t, source(801, '^'), /expanded identifier bytes/);
  assert.throws(
    () => optimizeLogic(readVerilog(source(801, '^')).logic),
    /expanded identifier bytes/,
  );
  const { cwd, run } = context(t);
  writeFileSync(join(cwd, 'ok.v'), source(3, '^'));
  assert.equal(JSON.parse(run('ok.v', 'out')).status, 'PASS');
});

test('caps original gates, expanded NAND count and dead addresses at the replay boundary', (t) => {
  const design = (count, op) =>
    'module m(input a,b,output y); assign y=a;' +
    Array.from({ length: count }, (_, i) => 'wire n' + i + '=a' + op + 'b;').join('') +
    'endmodule';
  overBudget(t, design(4097, '&'), /instruction budget/);
  overBudget(t, design(1025, '^'), /NAND expansion/);
  const { cwd, run } = context(t);
  writeFileSync(join(cwd, 'ok.v'), design(1024, '^'));
  assert.equal(JSON.parse(run('ok.v', 'out')).omitted, 4096);
  const plan = JSON.parse(readFileSync(join(cwd, 'out', 'schedule.json'), 'utf8'));
  assert.equal(plan.dead.length, 4096);
  assert.equal(plan.dead.at(-1), 4095);
});

test(
  'Icarus checks the input and optimized file with positional ports against independent equations',
  { skip: process.env.SCHEMATIC_TEST_HDL !== '1' },
  (t) => {
    const { cwd, run } = context(t);
    run(fixture, 'out');
    writeFileSync(
      join(cwd, 'tb.v'),
      `module tb;
  reg B,A,C;
  wire Z,Y,W;
  integer i;
  shuffle dut(B,A,C,Z,Y,W);
  initial for (i = 0; i < 8; i = i + 1) begin
    {B,A,C} = i[2:0];
    #1;
    $display("%b",{Z,Y,W});
  end
endmodule
`,
    );
    const options = { cwd, encoding: 'utf8', timeout: 30000 };
    const base = process.env.IVERILOG_BASE;
    const expected = Array.from({ length: 8 }, (_, i) => Object.values(vector(i).outputs).join(''));
    for (const file of [fixture, join('out', 'structural.v')]) {
      execFileSync(
        'iverilog',
        [...(base ? ['-B', base] : []), '-g2005', '-s', 'tb', '-o', 'out.vvp', file, 'tb.v'],
        options,
      );
      const rows = execFileSync('vvp', ['out.vvp'], options).trim().split(/\r?\n/);
      assert.deepEqual(rows, expected);
    }
  },
);
