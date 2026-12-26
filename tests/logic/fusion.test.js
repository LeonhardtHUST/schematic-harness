import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { compareLogic } from '../../packages/equivalence/index.js';
import { readVerilog } from '../../packages/hdl/read-verilog.js';
import { evaluateLogic, topologicalNodes } from '../../packages/logic/index.js';
import { fuseAndNot } from '../../packages/logic/fusion.js';

const fixture = fileURLToPath(
  new URL('../../docs/evidence/hdl/fusion/interlock.v', import.meta.url),
);
const cli = fileURLToPath(new URL('../../scripts/hdl-fuse.mjs', import.meta.url));
const inputs = (n) => ({ A: (n >> 2) & 1, B: (n >> 1) & 1, C: n & 1 });
function spec(n) {
  const { A, B, C } = inputs(n);
  return {
    Y: B & (A | C),
    Z: B & (A ^ C),
    TAP: A & C,
    INV: 1 - (A & C),
    SHARED: 1 - (B & C),
  };
}
function directory(t) {
  const base = mkdtempSync(join(tmpdir(), 'fusion-test-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  return base;
}

test('fusion preserves both fanout and exposed AND wires while contracting cascaded pairs', () => {
  const { logic } = readVerilog(readFileSync(fixture, 'utf8'));
  const { source, target, witness } = fuseAndNot(logic);
  assert.equal(source.nodes.length, 10);
  assert.equal(target.nodes.length, 8);
  assert.deepEqual(
    witness.map((w) => w.removed),
    ['ab', 'enable'],
  );
  for (const original of ['bc', 'ac'])
    assert.equal(target.nodes.find((g) => g.id === original).op, 'and');
  for (const graph of [source, target])
    for (let n = 0; n < 8; n++) assert.deepEqual(evaluateLogic(graph, inputs(n)), spec(n));
  assert.deepEqual(fuseAndNot(target).witness, []);
  target.nodes[0].args[0] = 'C';
  const result = compareLogic(source, target);
  assert.equal(result.status, 'FAIL');
  assert.deepEqual(result.counterexample.inputs, inputs(3));
  assert.deepEqual(result.counterexample.differentOutputs, ['Z']);
  assert.deepEqual(source.nodes[0].args, ['A', 'B']);
});

test('reschedules non-adjacent gates without changing the source graph or its inputs', () => {
  const { logic } = readVerilog(`module t(input A,B,C,output Y,Z);
    wire aa,bb,zz;
    and (aa,A,B);
    not (bb,C);
    not (zz,aa);
    assign Y = zz;
    assign Z = bb;
  endmodule`);
  const original = structuredClone(logic);
  logic.nodes.reverse();
  const { source, target, witness } = fuseAndNot(logic);
  assert.deepEqual(witness, [{ removed: 'aa', kept: 'zz' }]);
  assert.deepEqual(
    source.nodes.map(({ id }) => id),
    ['bb', 'aa', 'zz'],
  );
  assert.deepEqual(topologicalNodes(source), original.nodes);
  assert.deepEqual(logic.nodes, [...original.nodes].reverse());
  assert.deepEqual(compareLogic(logic, target), { status: 'PASS', checked: 8 });
  assert.deepEqual(fuseAndNot(original), { source, target, witness });
  logic.nodes.at(-1).args[0] = 'zz';
  assert.throws(() => fuseAndNot(logic), / -> /);
});

test('a direct output, alias or additional unused consumer still prevents removal', () => {
  const { logic } = readVerilog(`module t(input a,b,output y,z);
    wire p,q,alias_p,unused;
    and(p,a,b);
    and(q,b,a);
    assign alias_p = p;
    assign y = ~p;
    assign z = alias_p;
    or(unused,q,q);
    wire inv;
    not(inv,q);
  endmodule`);
  const { target, witness } = fuseAndNot(logic);
  assert.deepEqual(witness, []);
  assert.deepEqual(target, logic);
});

test('the scalar fusion CLI records the real graph, rejects unknown and refuses overwrite', (t) => {
  const cwd = directory(t);
  const run = (...args) =>
    execFileSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8', stdio: 'pipe' });
  assert.deepEqual(JSON.parse(run(fixture, 'out')), { status: 'PASS', checked: 8, fused: 2 });
  const input = readVerilog(readFileSync(fixture, 'utf8')).logic;
  const read = (name) => readFileSync(join(cwd, 'out', name), 'utf8');
  const bundle = JSON.parse(read('fusion.json'));
  assert.deepEqual(bundle, fuseAndNot(input));
  assert.deepEqual(bundle.target, JSON.parse(read('logic.json')));
  assert.deepEqual(
    compareLogic(input, readVerilog(read('structural.v')).logic),
    JSON.parse(read('comparison.json')),
  );
  assert.throws(() => run(fixture, 'out'), /EEXIST/);
  const names = Array.from({ length: 17 }, (_, i) => 'a' + i);
  writeFileSync(
    join(cwd, 'large.v'),
    'module t(input ' + names.join(',') + ',output y); assign y = a0; endmodule',
  );
  assert.throws(
    () => run('large.v', 'large'),
    (err) => err.status === 2 && JSON.parse(err.stdout).status === 'UNKNOWN',
  );
  assert.throws(() => readFileSync(join(cwd, 'large', 'fusion.json')), /ENOENT/);
});

test(
  'Icarus checks both the input and emitted NAND circuit against independent output formulas',
  { skip: process.env.SCHEMATIC_TEST_HDL !== '1' },
  (t) => {
    const cwd = directory(t);
    const options = { cwd, encoding: 'utf8', timeout: 30000 };
    execFileSync(process.execPath, [cli, fixture, 'out'], options);
    writeFileSync(
      join(cwd, 'tb.v'),
      `module tb;
  reg A,B,C;
  wire Y,Z,TAP,INV,SHARED;
  integer i;
  interlock dut(.A(A),.B(B),.C(C),.Y(Y),.Z(Z),.TAP(TAP),.INV(INV),.SHARED(SHARED));
  initial for (i = 0; i < 8; i = i + 1) begin
    {A,B,C} = i[2:0];
    #1;
    $display("%b", {Y,Z,TAP,INV,SHARED});
  end
endmodule
`,
    );
    const base = process.env.IVERILOG_BASE;
    const expected = Array.from({ length: 8 }, (_, i) => Object.values(spec(i)).join(''));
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
