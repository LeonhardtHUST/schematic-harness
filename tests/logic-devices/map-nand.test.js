import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { checkPackage } from '../../packages/logic-devices/index.js';
import { mapNand } from '../../packages/logic-devices/map-nand.js';
import { readYosys } from '../../packages/hdl/read-yosys.js';
import { evaluateLogic } from '../../packages/logic/index.js';
import { prepare, index } from '../../packages/editor/model.js';
import { runERC } from '../../packages/core/erc.js';

const read = (path) =>
  JSON.parse(readFileSync(new URL('../../docs/evidence/' + path, import.meta.url)));
const original = checkPackage(
  read('multistage/adder/input.ir.json'),
  read('hdl/adder/interface.json'),
).logic;

function checkAdder(logic) {
  const result = mapNand(logic);
  const { ir, contract } = result;
  assert.equal(ir.components.length, 3);
  assert.deepEqual(contract.unused, ['U3.B', 'U3.C', 'U3.D']);
  assert.equal(runERC(ir).valid, true);
  const project = prepare({ ir });
  assert.equal(project.layout.parts.length, 3);
  const nodes = index(project);
  assert.ok(project.layout.wires.length);
  for (const { a, b } of project.layout.wires) assert.equal(nodes.get(a).net, nodes.get(b).net);
  const { logic: restored } = checkPackage(project.ir, contract);
  for (let i = 0; i < 8; i++) {
    const A = i >> 2,
      B = (i >> 1) & 1,
      CIN = i & 1;
    const got = evaluateLogic(restored, { A, B, CIN });
    const n = A + B + CIN;
    assert.deepEqual(got, { SUM: n % 2, COUT: Math.floor(n / 2) });
  }
  const reversed = structuredClone(logic);
  reversed.nodes.reverse();
  reversed.ports.reverse();
  assert.deepEqual(mapNand(reversed), result);
  return ir;
}

test('rebuild all twelve explicit units, including grounded spares', () => {
  const ir = checkAdder(original);
  assert.deepEqual(ir.source.logic_units['U3.B'], ['U3.B']);
});

test('fold nine AND/NOT pairs and allocate exactly three new spares', () => {
  const logic = structuredClone(original);
  logic.nodes = logic.nodes
    .filter((n) => n.op === 'nand' && !n.args.includes('GND'))
    .flatMap(({ id, args }) => [
      { id: id + '_and', op: 'and', args },
      { id, op: 'not', args: [id + '_and'] },
    ]);
  const ir = checkAdder(logic);
  const last = ir.components[2];
  assert.deepEqual(ir.source.logic_units['U3.A'], ['U3.A_and', 'U3.A']);
  assert.deepEqual(ir.source.logic_units['U3.B'], []);
  assert.deepEqual(last.power_unit_connections, { 7: 'GND', 14: 'VCC' });
  for (const pin of [4, 5, 9, 10, 12, 13]) assert.equal(last.terminals[pin], 'GND');
  assert.deepEqual(
    [6, 8, 11].map((pin) => last.terminals[pin]),
    ['NC1', 'NC2', 'NC3'],
  );
  assert.equal(ir.observations.wires.flatMap((w) => w.pins).length, 42);
});

test('Yosys bit-level NAND cells map to a physical package without reserved net collisions', () => {
  const input = (bit) => ({ direction: 'input', bits: [bit] });
  const { logic } = readYosys({
    creator: 'Yosys 0.72',
    modules: {
      demo: {
        attributes: { top: '1' },
        ports: { N1: input(2), b: input(3), NC1: { direction: 'output', bits: [4] } },
        cells: {
          gate: {
            hide_name: 0,
            type: '$_NAND_',
            parameters: {},
            attributes: {},
            port_directions: { A: 'input', B: 'input', Y: 'output' },
            connections: { A: [2], B: [3], Y: [4] },
          },
        },
        netnames: {},
      },
    },
  });
  const { ir, contract } = mapNand(logic);
  const result = checkPackage(ir, contract);
  assert.equal(ir.components[0].terminals[6], 'NC2');
  assert.deepEqual(evaluateLogic(result.logic, { N1: 1, b: 1 }), { NC1: 0 });
});

const pair = () => ({
  module: 'one',
  ir_version: 'logic-ir/1.0',
  ports: [
    { name: 'a', direction: 'input', width: 1 },
    { name: 'y', direction: 'output', width: 1, source: 'q' },
  ],
  nodes: [
    { id: 'p', op: 'and', args: ['a', 'a'] },
    { id: 'q', op: 'not', args: ['p'] },
  ],
});
test('refuse shared AND results, output aliases, unsupported gates and unused external inputs', () => {
  const extra = (source) => ({ name: 'z', direction: 'output', width: 1, source });
  const rejected = [
    [(g) => g.ports.push(extra('p')), /AND must drive only one NOT/],
    [(g) => g.nodes.push({ id: 'other', op: 'not', args: ['p'] }), /AND must drive only one NOT/],
    [(g) => g.ports.push(extra('q')), /output alias/],
    [(g) => g.ports.push(extra('a')), /output alias/],
    [(g) => g.ports.push({ name: 'c', direction: 'input', width: 1 }), /unused input/],
    [
      (g) => {
        g.ports[1].name = 'GND';
      },
      /unsupported port/,
    ],
    [
      (g) => {
        g.nodes[0].op = 'or';
      },
      /unsupported operation or/,
    ],
    [
      (g) => {
        g.nodes[0].op = 'nand';
      },
      /unsupported operation not/,
    ],
    [(g) => g.nodes.push({ id: 'dead', op: 'nand', args: ['a', 'a'] }), /grounded spare/],
  ];
  for (const [change, error] of rejected) {
    const logic = pair();
    change(logic);
    assert.throws(() => mapNand(logic), error);
  }
});
