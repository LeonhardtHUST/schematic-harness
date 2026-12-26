import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { compareLogic } from '../../packages/equivalence/index.js';
import { readYosys } from '../../packages/hdl/read-yosys.js';
import { evaluateLogic } from '../../packages/logic/index.js';
import { checkPackage } from '../../packages/logic-devices/index.js';

const fixture = (file) =>
  JSON.parse(readFileSync(new URL('../../docs/evidence/' + file, import.meta.url)));
const input = (name) => ({ name, direction: 'input', width: 1 });
const output = (name, source) => ({ name, direction: 'output', width: 1, source });
const gate = (id, op, ...args) => ({ id, op, args });
const graph = (ports, nodes = []) => ({ ir_version: 'logic-ir/1.0', module: 'test', ports, nodes });

test('original package, exported Yosys graph and reconstructed schematic agree on all eight vectors', () => {
  const contract = fixture('hdl/adder/interface.json');
  const original = checkPackage(fixture('multistage/adder/input.ir.json'), contract).logic;
  const readback = readYosys(fixture('hdl/adder/assign.yosys.json')).logic;
  const rebuilt = checkPackage(fixture('hdl/adder/rebuilt.schematic.json').ir, contract).logic;
  for (const other of [readback, rebuilt])
    assert.deepEqual(compareLogic(original, other), { status: 'PASS', checked: 8 });
  const carry = original.nodes.find((n) => n.id === 'U3.A');
  carry.args[1] = carry.args[0];
  assert.deepEqual(compareLogic(rebuilt, original), {
    status: 'FAIL',
    checked: 4,
    counterexample: {
      inputs: { A: 0, B: 1, CIN: 1 },
      left: { SUM: 0, COUT: 1 },
      right: { SUM: 0, COUT: 0 },
      differentOutputs: ['COUT'],
    },
  });
});

test('each packed gate agrees with the scalar evaluator on every isolated row', () => {
  const ports = [input('B'), input('A'), output('Y', 'out')];
  for (const op of ['and', 'or', 'nand', 'nor', 'xor', 'not', 'zero', 'one']) {
    const args = { zero: [], one: [], not: ['A'] }[op] ?? ['A', 'B'];
    const subject = graph(ports, [gate('out', op, ...args)]);
    for (let i = 0; i < 4; i++) {
      const inputs = { A: i >> 1, B: i & 1 };
      const expected = evaluateLogic(subject, inputs);
      const toggled = graph([...ports].reverse(), [
        gate('out', 'xor', 'active', 'base'),
        gate('base', op, ...args),
        gate('active', 'and', inputs.A ? 'A' : 'na', inputs.B ? 'B' : 'nb'),
        gate('na', 'not', 'A'),
        gate('nb', 'not', 'B'),
      ]);
      const result = compareLogic(subject, toggled);
      assert.equal(result.status, 'FAIL');
      assert.equal(result.checked, i + 1);
      assert.deepEqual(result.counterexample.inputs, inputs);
      assert.deepEqual(result.counterexample.left, expected);
      assert.deepEqual(result.counterexample.right, evaluateLogic(toggled, inputs));
    }
  }
});

test('zero-input designs use one assignment and report all changed named outputs', () => {
  const ports = [output('a', 's'), output('__proto__', 's')];
  const lo = graph(ports, [gate('s', 'zero')]);
  const hi = graph([...ports].reverse(), [gate('s', 'one')]);
  assert.deepEqual(compareLogic(lo, lo), { status: 'PASS', checked: 1 });
  assert.deepEqual(compareLogic(lo, hi).counterexample, {
    inputs: {},
    left: { a: 0, ['__proto__']: 0 },
    right: { a: 1, ['__proto__']: 1 },
    differentOutputs: ['__proto__', 'a'],
  });
});

test('finds a difference in the last row at the input limit and never truncates over-budget jobs', () => {
  const names = Array.from({ length: 16 }, (_, i) => 'A' + i);
  const ports = [...names.map(input), output('Y', 's')];
  let previous = names[0];
  const ands = names.slice(1).map((name, i) => {
    const node = gate(i === 14 ? 's' : 'g' + i, 'and', previous, name);
    previous = node.id;
    return node;
  });
  const zero = graph(ports, [gate('s', 'zero')]);
  const result = compareLogic(zero, graph(ports, ands));
  assert.equal(result.status, 'FAIL');
  assert.equal(result.checked, 65536);
  assert.ok(Object.values(result.counterexample.inputs).every((b) => b === 1));
  for (const big of [
    graph([...ports, input('A16')], zero.nodes),
    graph(ports, [...zero.nodes, ...Array.from({ length: 256 }, (_, i) => gate('t' + i, 'one'))]),
  ])
    assert.deepEqual(compareLogic(big, big), {
      status: 'UNKNOWN',
      checked: 0,
      reason: 'BUDGET_EXCEEDED',
    });
});

test('incompatible interfaces and invalid diagrams cannot receive PASS', () => {
  const wire = graph([input('A'), output('Y', 'A')]);
  for (const other of [
    graph([input('Y'), output('A', 'Y')]),
    graph([input('A'), output('Y', 'A'), output('X', 'A')]),
  ]) {
    const result = compareLogic(wire, other);
    assert.equal(result.status, 'UNSUPPORTED');
    assert.equal(result.reason, 'INTERFACE_MISMATCH');
    assert.equal(result.checked, 0);
  }
  const cycle = graph(wire.ports, [gate('x', 'not', 'x')]);
  assert.deepEqual(compareLogic(wire, cycle), {
    status: 'UNSUPPORTED',
    checked: 0,
    reason: 'COMBINATIONAL_CYCLE',
    path: '$.nodes[0].args[0]',
    side: 'right',
  });
});
