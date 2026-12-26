import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { compareLogic } from '../../packages/equivalence/index.js';
import { compareSequentialCuts } from '../../packages/equivalence/sequential.js';
import { readVerilog } from '../../packages/hdl/read-verilog.js';
import { readSequential } from '../../packages/hdl/sequential.js';
import {
  eliminateCommonExpressions,
  eliminateSequential,
  matchReadback,
} from '../../packages/logic/cse.js';
import { runTrace } from '../../packages/logic/sequential.js';

const fixture = fileURLToPath(new URL('../../docs/evidence/hdl/cse/shared.sv', import.meta.url));
const cli = fileURLToPath(new URL('../../scripts/hdl-cse.mjs', import.meta.url));
const source = readSequential(readFileSync(fixture, 'utf8')).ir;
function context(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'cse-test-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const run = (file) =>
    execFileSync(process.execPath, [cli, file, 'out'], {
      cwd,
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: 30000,
    });
  const read = (name) => readFileSync(join(cwd, 'out', name), 'utf8');
  return { cwd, run, read };
}

test('CSE merges each commutative pair, unary gates and constants but respects opcodes', () => {
  const wires = ['and', 'nand', 'or', 'nor', 'xor']
    .map(
      (op, i) =>
        'wire a' + i + ', b' + i + '; ' + op + '(a' + i + ',a,b); ' + op + '(b' + i + ',b,a);',
    )
    .join('\n');
  const { logic } = readVerilog(
    'module t(input a,b,output z,o);' +
      wires +
      "wire x=~a,y=~a,c=1'b1,d=1'b1,e=1'b0,f=1'b0; assign z=b0; assign o=a0; endmodule",
  );
  const original = structuredClone(logic);
  const result = eliminateCommonExpressions(logic);
  assert.deepEqual(logic, original);
  assert.equal(result.source.nodes.length, 16);
  assert.equal(result.target.nodes.length, 8);
  assert.equal(new Set(result.target.nodes.map((n) => n.op)).size, 8);
  assert.equal(result.aliases.length, 8);
  assert.deepEqual(
    result.target.ports.slice(-2).map((p) => p.source),
    ['a0', 'a0'],
  );
  assert.deepEqual(compareLogic(logic, result.target), { status: 'PASS', checked: 4 });
  logic.nodes.reverse();
  assert.deepEqual(eliminateCommonExpressions(logic), result);
  assert.deepEqual(eliminateCommonExpressions(result.target).aliases, []);
});

test('CSE signatures distinguish unusual identifiers and keep repeated inputs', () => {
  const { logic } = readVerilog(
    'module m(input a,b,c,d, output x,y); assign x=a^b; assign y=c^d; endmodule',
  );
  const names = ['a,b', 'c', 'a', 'b,c'];
  for (const [i, name] of names.entries()) logic.ports[i].name = name;
  logic.nodes[0].args = names.slice(0, 2);
  logic.nodes[1].args = names.slice(2);
  assert.deepEqual(eliminateCommonExpressions(logic).aliases, []);
  logic.nodes[0].args = ['c', 'c'];
  logic.nodes[1].args = ['c', 'c'];
  const { target } = eliminateCommonExpressions(logic);
  assert.equal(target.nodes.length, 1);
  assert.deepEqual(target.nodes[0].args, ['c', 'c']);
});

test('CSE reuses fanout through aliases while preserving all D and observable ports', () => {
  const result = eliminateSequential(source);
  assert.deepEqual(result.aliases, [
    { removed: 'ax_copy', kept: 'ax' },
    { removed: 'bx_copy', kept: 'bx' },
    { removed: 'mix1', kept: 'mix0' },
  ]);
  assert.deepEqual(result.source, source);
  const { target } = result;
  assert.deepEqual(target.registers, source.registers);
  assert.deepEqual(target.portOrder, source.portOrder);
  assert.deepEqual(
    target.logic.ports.filter((p) => p.direction === 'output').map((p) => p.source),
    ['mix0', 'mix0', 'ax', 'a', 'b', 'ax', 'bx'],
  );
  assert.equal(compareSequentialCuts(source, target).status, 'PASS');
  const wrong = structuredClone(target);
  wrong.logic.ports.find((p) => p.name === target.registers[1].next).source = 'ax';
  const diff = compareSequentialCuts(source, wrong);
  assert.equal(diff.status, 'FAIL');
  assert.deepEqual(diff.counterexample.differentOutputs, [diff.stateDrivers.b]);
  const pulse = {
    initial: { a: 1, b: 0 },
    events: [
      { event: 'assert', inputs: { c: 0, rst_n: 0 } },
      { event: 'edge', inputs: { c: 0, rst_n: 1 } },
    ],
  };
  assert.equal(runTrace(target, pulse)[1].outputs.last, 1);
  assert.equal(runTrace(wrong, pulse)[1].outputs.last, 0);
  target.registers[0].reset = 1;
  assert.equal(source.registers[0].reset, 0);
});

test('two registers with the same D retain independent Qs and reset values', () => {
  const ir = readSequential(`module m(input logic clk,r,c,output logic x,y);
    logic a,b;
    assign x=a^c;
    assign y=b^c;
    always_ff @(posedge clk) if(r) begin a<=1'b0; b<=1'b1; end
    else begin a<=~c; b<=~c; end
  endmodule`).ir;
  const { target, aliases } = eliminateSequential(ir);
  assert.equal(aliases.length, 1);
  assert.equal(target.logic.nodes.filter((n) => n.op === 'xor').length, 2);
  assert.deepEqual(
    target.registers.map((r) => r.name),
    ['a', 'b'],
  );
  assert.deepEqual(
    runTrace(target, {
      initial: { a: 0, b: 0 },
      events: [{ event: 'edge', inputs: { c: 1, r: 1 } }],
    })[0].outputs,
    { x: 1, y: 0 },
  );
});

test('CSE emits a scalar module retaining output aliases and positional order', (t) => {
  const { cwd, run, read } = context(t);
  const text = 'module combo(input b,a,output z,y); assign z=a|b; assign y=b|a; endmodule';
  writeFileSync(join(cwd, 'test.v'), text);
  assert.deepEqual(JSON.parse(run('test.v')), { status: 'PASS', checked: 4, removed: 1 });
  const { target, names } = JSON.parse(read('cse.json'));
  const rb = readVerilog(read('structural.v')).logic;
  assert.deepEqual(
    rb.ports.map((p) => p.name),
    ['b', 'a', 'z', 'y'],
  );
  assert.equal(rb.ports[2].source, rb.ports[3].source);
  assert.deepEqual(matchReadback(target, rb), names);
  rb.nodes[0].op = 'and';
  assert.throws(() => matchReadback(target, rb), /Unmatched/);
  assert.throws(() => run('test.v'), /EEXIST/);
});

function expected(a, b, c, rst) {
  const state = rst ? { a: a ^ c, b: b ^ c } : { a: 0, b: 1 };
  const seen = state.a ^ c;
  const p = seen & (state.b ^ c);
  return { state, outputs: { p, p_copy: p, seen, first: state.a, last: state.b } };
}
test('the sequential witness and disk readback satisfy every old state, edge and asynchronous reset', (t) => {
  const { run, read } = context(t);
  assert.deepEqual(JSON.parse(run(fixture)), { status: 'PASS', checked: 8, removed: 3 });
  const { target, readback, aliases, names } = JSON.parse(read('cse.json'));
  assert.deepEqual({ source, target, aliases }, eliminateSequential(source));
  assert.deepEqual(readback, readSequential(read('optimized.sv')).ir);
  assert.deepEqual(names, matchReadback(target.logic, readback.logic));
  for (const graph of [source, target, readback])
    for (const a of [0, 1])
      for (const b of [0, 1])
        for (const c of [0, 1])
          for (const [event, rst_n] of [
            ['edge', 1],
            ['edge', 0],
            ['assert', 0],
          ])
            assert.deepEqual(
              runTrace(graph, { initial: { a, b }, events: [{ event, inputs: { c, rst_n } }] }),
              [expected(a, b, c, rst_n)],
            );
});

test('invalid graphs and input or comparison budgets cannot create CSE output', (t) => {
  const { cwd, run } = context(t);
  for (const design of [
    'module bad(input ' +
      Array.from({ length: 17 }, (_, i) => 'x' + i).join(',') +
      ',output y); assign y=x0; endmodule',
    'module bad(input ' + 'a'.repeat(10000) + ",output y); assign y=1'b0; endmodule",
  ]) {
    writeFileSync(join(cwd, 'bad.v'), design);
    assert.throws(
      () => run('bad.v'),
      (e) => e.status === 2 && JSON.parse(e.stdout).status === 'UNKNOWN',
    );
    assert.equal(existsSync(join(cwd, 'out')), false);
  }
  const invalid = structuredClone(source);
  invalid.registers[1].next = invalid.registers[0].next;
  assert.throws(() => eliminateSequential(invalid), /unique next-state/);
});

test(
  'Icarus checks reset and clocked observations on both physical HDL files',
  { skip: process.env.SCHEMATIC_TEST_HDL !== '1' },
  (t) => {
    const { cwd, run } = context(t);
    run(fixture);
    const options = { cwd, encoding: 'utf8', timeout: 30000 };
    writeFileSync(
      join(cwd, 'tb.sv'),
      `module tb;
      reg clk=0, rst_n=1, c=0;
      wire p,copy,seen,qa,qb;
      shared dut(clk,rst_n,c,p,copy,seen,qa,qb);
      integer i;
      initial begin
        #1; rst_n=0; #1; $display("%b",{p,copy,seen,qa,qb});
        for(i=0;i<16;i=i+1) begin
          c=i[0]^i[2]; rst_n=(i%7!=0);
          #1; clk=1; #1; $display("%b",{p,copy,seen,qa,qb}); clk=0; #1;
        end
      end
    endmodule`,
    );
    const rows = ['00001'];
    let state = { a: 0, b: 1 };
    for (let i = 0; i < 16; i++) {
      const result = expected(state.a, state.b, (i ^ (i >> 2)) & 1, Number(i % 7 !== 0));
      rows.push(Object.values(result.outputs).join(''));
      state = result.state;
    }
    const base = process.env.IVERILOG_BASE;
    for (const file of [fixture, join('out', 'optimized.sv')]) {
      execFileSync(
        'iverilog',
        [...(base ? ['-B', base] : []), '-g2012', '-s', 'tb', '-o', 'test.vvp', file, 'tb.sv'],
        options,
      );
      assert.deepEqual(execFileSync('vvp', ['test.vvp'], options).trim().split(/\r?\n/), rows);
    }
  },
);
