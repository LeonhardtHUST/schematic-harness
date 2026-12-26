import assert from 'node:assert/strict';
import { test } from 'node:test';
import Ajv from 'ajv/dist/2020.js';
import schema from '../../spec/logic-ir/logic-ir.schema.json' with { type: 'json' };
import {
  evaluateLogic,
  LogicIRError,
  topologicalNodes,
  validateLogicIR,
} from '../../packages/logic/index.js';

const input = (name) => ({ name, direction: 'input', width: 1 });
const output = (name, source) => ({ name, direction: 'output', width: 1, source });
const gate = (id, op, ...args) => ({ id, op, args });
const graph = (ports, nodes) => ({ ir_version: 'logic-ir/1.0', module: 'demo', ports, nodes });
const inverter = () => graph([input('A'), output('Y', 'n')], [gate('n', 'not', 'A')]);

test('wire format and runtime agree on operation arities and port shape', () => {
  const shape = new Ajv({ strict: true, ownProperties: true }).compile(schema);
  const arity = { zero: 0, one: 0, not: 1, and: 2, nand: 2, or: 2, nor: 2, xor: 2, invalid: -1 };
  for (const [op, expected] of Object.entries(arity)) {
    for (let n = 0; n <= 3; n++) {
      const ir = inverter();
      ir.nodes[0] = gate('n', op, ...Array(n).fill('A'));
      assert.equal(shape(ir), expected === n);
      if (expected === n) assert.equal(validateLogicIR(ir), ir);
      else assert.throws(() => validateLogicIR(ir), LogicIRError);
    }
  }
  for (const ports of [
    [input('A')],
    [input('A'), output('Y', '')],
    [input('A'), { name: 'Y', direction: 'output', width: 1 }],
    [{ ...input('A'), source: 'n' }, output('Y', 'A')],
    [{ ...input('A'), width: 2 }, output('Y', 'A')],
  ]) {
    const ir = graph(ports, []);
    assert.equal(shape(ir), false);
    assert.throws(() => validateLogicIR(ir), LogicIRError);
  }
});

test('all gates implement the binary truth tables, including repeated inputs and fanout', () => {
  const tables = {
    zero: '0000',
    one: '1111',
    not: '1100',
    and: '0001',
    nand: '1110',
    or: '0111',
    nor: '1000',
    xor: '0110',
    repeated: '1100',
  };
  const ir = graph(
    [input('A'), input('B'), ...Object.keys(tables).map((op) => output(op, op + '_gate'))],
    [
      gate('one_gate', 'one'),
      gate('zero_gate', 'zero'),
      gate('not_gate', 'not', 'A'),
      gate('repeated_gate', 'nand', 'A', 'A'),
      ...['and', 'nand', 'or', 'nor', 'xor'].map((op) => gate(op + '_gate', op, 'A', 'B')),
    ],
  );
  assert.equal(validateLogicIR(ir), ir);
  for (let i = 0; i < 4; i++) {
    const expected = Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, Number(v[i])]));
    assert.deepEqual(evaluateLogic(ir, { A: i >> 1, B: i & 1 }), expected);
  }
});

test('inputs may drive outputs directly, constants need no inputs, identifiers are case-sensitive', () => {
  const pass = graph([input('a'), output('A', 'a'), output('copy', 'a')], []);
  assert.deepEqual(evaluateLogic(pass, { a: 1 }), { A: 1, copy: 1 });
  const tie = graph([output('X', 'hi')], [gate('hi', 'one')]);
  assert.deepEqual(evaluateLogic(tie, {}), { X: 1 });
});

test('names in the Object prototype are ordinary signals, never inherited input values', () => {
  const ir = graph(
    [input('constructor'), output('__proto__', 'toString')],
    [gate('toString', 'not', 'constructor')],
  );
  assert.throws(() => evaluateLogic(ir, {}), { code: 'MISSING_INPUT' });
  const result = evaluateLogic(ir, { constructor: 1 });
  assert.deepEqual(result, { ['__proto__']: 0 });
  assert.equal(Object.getPrototypeOf(result), Object.prototype);
});

test('ripple adder preserves carry for every 4-bit input pair and carry in, regardless of declaration order', () => {
  const ir = graph([input('c0'), output('carry', 'c4')], []);
  for (let i = 0; i < 4; i++) {
    const a = 'a' + i,
      b = 'b' + i,
      c = 'c' + i,
      x = 'x' + i;
    ir.ports.push(input(a), input(b), output('sum' + i, 's' + i));
    ir.nodes.push(
      gate(x, 'xor', a, b),
      gate('s' + i, 'xor', x, c),
      gate('ab' + i, 'and', a, b),
      gate('xc' + i, 'and', x, c),
      gate('c' + (i + 1), 'or', 'ab' + i, 'xc' + i),
    );
  }
  const order = topologicalNodes(ir);
  ir.nodes.reverse();
  ir.ports.reverse();
  const before = structuredClone(ir);
  assert.deepEqual(topologicalNodes(ir), order);
  for (let a = 0; a < 16; a++) {
    for (let b = 0; b < 16; b++) {
      for (const c0 of [0, 1]) {
        const inputs = { c0 };
        for (let i = 0; i < 4; i++) {
          inputs['a' + i] = (a >> i) & 1;
          inputs['b' + i] = (b >> i) & 1;
        }
        const { sum0, sum1, sum2, sum3, carry } = evaluateLogic(ir, inputs);
        assert.equal(sum0 + 2 * sum1 + 4 * sum2 + 8 * sum3 + 16 * carry, a + b + c0);
      }
    }
  }
  assert.deepEqual(ir, before);
});

test('long dependency chains do not require recursive evaluation or validation', () => {
  const nodes = Array.from({ length: 12000 }, (_, i) => gate('n' + i, 'not', 'n' + (i + 1)));
  const ir = graph([input('n12000'), output('Y', 'n0')], nodes);
  assert.deepEqual(evaluateLogic(ir, { n12000: 1 }), { Y: 1 });
});

test('validation, ordering, and evaluation reject the same malformed graphs with exact locations', () => {
  const cases = [
    [(ir) => (ir.ir_version = 'schematic-ir/1.0'), 'UNSUPPORTED_VERSION', '$.ir_version'],
    [(ir) => (ir.module = ' '), 'INVALID_NAME', '$.module'],
    [(ir) => (ir.layout = {}), 'INVALID_SHAPE', '$.layout'],
    [(ir) => (ir.nodes = {}), 'INVALID_SHAPE', '$.nodes'],
    [(ir) => (ir.ports = []), 'MISSING_OUTPUT', '$.ports'],
    [(ir) => ir.ports.push(input('A')), 'DUPLICATE_ID', '$.ports[2].name'],
    [(ir) => (ir.ports[1].name = 'n'), 'DUPLICATE_ID', '$.nodes[0].id'],
    [(ir) => (ir.ports[0].width = 2), 'UNSUPPORTED_WIDTH', '$.ports[0].width'],
    [(ir) => (ir.ports[0].direction = 'inout'), 'INVALID_DIRECTION', '$.ports[0].direction'],
    [(ir) => (ir.ports[0].source = 'n'), 'INVALID_SOURCE', '$.ports[0].source'],
    [(ir) => delete ir.ports[1].source, 'INVALID_SOURCE', '$.ports[1].source'],
    [(ir) => (ir.ports[1].source = 'NC'), 'UNKNOWN_REFERENCE', '$.ports[1].source'],
    [(ir) => (ir.ports[1].source = 'Y'), 'OUTPUT_REFERENCE', '$.ports[1].source'],
    [(ir) => ir.nodes.push(gate('n', 'zero')), 'DUPLICATE_ID', '$.nodes[1].id'],
    [(ir) => (ir.nodes[0].id = 'A'), 'DUPLICATE_ID', '$.nodes[0].id'],
    [(ir) => (ir.nodes[0].args = ['Y']), 'OUTPUT_REFERENCE', '$.nodes[0].args[0]'],
    [(ir) => (ir.nodes[0].args = ['n']), 'COMBINATIONAL_CYCLE', '$.nodes[0].args[0]'],
    [(ir) => ir.nodes.push(gate('unused', 'not', 'NC')), 'UNKNOWN_REFERENCE', '$.nodes[1].args[0]'],
    [(ir) => (ir.nodes[0].op = 'constructor'), 'UNSUPPORTED_OP', '$.nodes[0].op'],
    [(ir) => (ir.nodes[0].op = 'and'), 'INVALID_ARITY', '$.nodes[0].args'],
    [(ir) => (ir.nodes[0].args = [null]), 'INVALID_NAME', '$.nodes[0].args[0]'],
    [(ir) => delete ir.nodes[0].args, 'INVALID_SHAPE', '$.nodes[0].args'],
  ];
  for (const [change, code, path] of cases) {
    const ir = inverter();
    change(ir);
    for (const fn of [validateLogicIR, topologicalNodes, evaluateLogic])
      assert.throws(() => fn(ir, { A: 0 }), { name: 'LogicIRError', code, path });
  }
});

test('cycle diagnostic isolates the cycle, including disconnected logic', () => {
  const ir = inverter();
  ir.nodes.push(gate('a', 'not', 'b'), gate('b', 'not', 'c'), gate('c', 'not', 'b'));
  assert.throws(() => evaluateLogic(ir, { A: 0 }), {
    code: 'COMBINATIONAL_CYCLE',
    message: '$.nodes[3].args[0]: b -> c -> b',
  });
});

test('evaluation requires every declared input exactly once as a numeric bit', () => {
  const ir = inverter();
  for (const A of [undefined, null, false, true, '0', '1', 2, -1, 0.1, NaN, {}, []])
    assert.throws(() => evaluateLogic(ir, { A }), { code: 'INVALID_BIT', path: 'inputs["A"]' });
  assert.throws(() => evaluateLogic(ir, { A: 0, Y: 1 }), { code: 'UNKNOWN_INPUT' });
  assert.throws(() => evaluateLogic(ir, Object.create({ A: 1 })), { code: 'INVALID_SHAPE' });
  assert.deepEqual(evaluateLogic(ir, Object.assign(Object.create(null), { A: 1 })), { Y: 0 });
});

test('rejects non-data properties, sparse arrays and non-JSON prototypes before accessing fields', () => {
  for (const invalid of [null, 'abc', [], new Date(), Object.create(inverter())])
    assert.throws(() => validateLogicIR(invalid), LogicIRError);
  const changed = [
    (ir) => delete ir.nodes[0],
    (ir) => (ir.ports.extra = true),
    (ir) => (ir.ports[0][Symbol('extra')] = true),
    (ir) => Object.defineProperty(ir.nodes[0].args, '0', { get: () => assert.fail() }),
    (ir) => Object.defineProperty(ir, 'nodes', { get: () => assert.fail() }),
  ];
  for (const change of changed) {
    const ir = inverter();
    change(ir);
    assert.throws(() => validateLogicIR(ir), { code: 'INVALID_SHAPE' });
  }
});
