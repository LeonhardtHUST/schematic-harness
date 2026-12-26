import assert from 'node:assert/strict';
import test from 'node:test';
import { readYosys } from '../../packages/hdl/read-yosys.js';
import { evaluateLogic } from '../../packages/logic/index.js';

const port = (direction, bit) => ({ direction, bits: [bit] });
const net = (bit) => ({ hide_name: 0, bits: [bit], attributes: { src: 'm.v:1.1-1.5' } });
function fixture() {
  return {
    creator: 'Yosys 0.72',
    modules: {
      match: {
        attributes: { top: '0001' },
        ports: { a: port('input', 2), b: port('input', 3), equal: port('output', 4) },
        cells: {
          // Inverted declaration order to exercise dependency resolution.
          invert: {
            hide_name: 1,
            type: '$not',
            parameters: { A_SIGNED: '0', A_WIDTH: '01', Y_WIDTH: '01' },
            attributes: { src: 'm.v:3.1-3.12' },
            port_directions: { A: 'input', Y: 'output' },
            connections: { A: [5], Y: [4] },
          },
          parity: {
            hide_name: 1,
            type: '$xor',
            parameters: {
              A_SIGNED: '0',
              A_WIDTH: '01',
              B_SIGNED: '0',
              B_WIDTH: '01',
              Y_WIDTH: '01',
            },
            attributes: { src: 'm.v:2.1-2.14' },
            port_directions: { A: 'input', B: 'input', Y: 'output' },
            connections: { A: [2], B: [3], Y: [5] },
          },
        },
        netnames: { a: net(2), b: net(3), diff: net(5), equal: net(4), mirror: net(4) },
      },
    },
  };
}

test('Yosys scalar cell outputs are reordered by drivers and retain net aliases', () => {
  const json = fixture();
  const { logic, origins } = readYosys(json);
  assert.deepEqual(json, fixture());
  assert.equal(logic.module, 'match');
  assert.deepEqual(logic.nodes, [
    { id: 'n5', op: 'xor', args: ['a', 'b'] },
    { id: 'n4', op: 'not', args: ['n5'] },
  ]);
  assert.equal(origins.equal.driver, 'n4');
  assert.deepEqual(origins.n4, {
    bit: 4,
    cell: 'invert',
    type: '$not',
    src: 'm.v:3.1-3.12',
    inputBits: [5],
    nets: [
      { name: 'equal', src: 'm.v:1.1-1.5' },
      { name: 'mirror', src: 'm.v:1.1-1.5' },
    ],
  });
  for (const a of [0, 1])
    for (const b of [0, 1])
      assert.deepEqual(evaluateLogic(logic, { a, b }), { equal: Number(a === b) });
  json.modules.match.cells = Object.fromEntries(Object.entries(json.modules.match.cells).reverse());
  assert.deepEqual(readYosys(json), { logic, origins });
});

test('Yosys constants and aliases are shared without colliding with port names', () => {
  const json = fixture();
  const { ports, cells } = json.modules.match;
  ports.n4 = port('output', 4);
  ports.const1 = port('output', '1');
  ports.low = port('output', '0');
  ports.pass = port('output', 2);
  cells.parity.connections.B = ['1'];
  const { logic, origins } = readYosys(json);
  assert.deepEqual(evaluateLogic(logic, { a: 1, b: 0 }), {
    equal: 1,
    n4: 1,
    const1: 1,
    low: 0,
    pass: 1,
  });
  assert.equal(logic.nodes.filter((n) => n.op === 'one').length, 1);
  assert.equal(origins.n4.driver, '_n4');
  assert.equal(origins.const1.driver, '_const1');
  assert.equal(origins.pass.driver, 'a');
});

test('Yosys bit-level primitive gates and unsigned word cells agree on one-bit data', () => {
  for (const [type, vector] of [
    ['$and', '0001'],
    ['$or', '0111'],
    ['$xor', '0110'],
    ['$_AND_', '0001'],
    ['$_NAND_', '1110'],
    ['$_OR_', '0111'],
    ['$_NOR_', '1000'],
    ['$_XOR_', '0110'],
  ]) {
    const json = fixture();
    const { cells, ports } = json.modules.match;
    cells.parity.type = type;
    if (type.startsWith('$_')) cells.parity.parameters = {};
    cells.invert.type = '$_NOT_';
    cells.invert.parameters = {};
    ports.gate = port('output', 5);
    const { logic } = readYosys(json);
    for (let i = 0; i < 4; i++) {
      const gate = Number(vector[i]);
      assert.deepEqual(evaluateLogic(logic, { a: i >> 1, b: i & 1 }), { gate, equal: 1 - gate });
    }
  }
});

test('Yosys readback rejects ambiguous designs and unsupported interfaces', () => {
  const bad = [
    [
      (top, json) => {
        json.creator = 'unknown';
      },
      /Yosys 0\.72/,
    ],
    [
      (top, json) => {
        json.modules.other = {};
      },
      /exactly one module/,
    ],
    [
      (top) => {
        delete top.attributes.top;
      },
      /explicit top/,
    ],
    [
      (top) => {
        top.attributes.blackbox = '1';
      },
      /blackbox/,
    ],
    [
      (top) => {
        top.memories = { m: {} };
      },
      /memories/,
    ],
    [
      (top) => {
        top.ports.b.direction = 'inout';
      },
      /direction/,
    ],
    [
      (top) => {
        top.ports.a.bits = [2, 9];
      },
      /single bit/,
    ],
    [
      (top) => {
        top.ports.a.signed = 1;
      },
      /signed/,
    ],
    [
      (top) => {
        top.ports.b.bits = [2];
      },
      /multiple drivers/,
    ],
    [
      (top) => {
        top.ports.a.bits = ['1'];
      },
      /unsupported constant/,
    ],
    [
      (top) => {
        top.ports.equal.bits = [31];
      },
      /undriven bit/,
    ],
    [
      (top) => {
        top.netnames.equal.bits = [3];
      },
      /inconsistent port/,
    ],
    [
      (top) => {
        top.netnames.mirror.bits = ['x'];
      },
      /unsupported constant/,
    ],
    [
      (top) => {
        top.netnames.mirror.bits = [7, 8];
      },
      /single bit/,
    ],
    [
      (top) => {
        top.netnames.mirror.attributes.init = '0';
      },
      /init/,
    ],
  ];
  for (const [mutate, error] of bad) {
    const json = fixture();
    mutate(json.modules.match, json);
    assert.throws(() => readYosys(json), error);
  }
});

test('Yosys readback checks disconnected logic, parameters, pin roles and bit encodings', () => {
  const bad = [
    [
      (c) => {
        c.type = '$dff';
      },
      /unsupported cell type/,
    ],
    [
      (c) => {
        c.connections.B = ['z'];
      },
      /unsupported constant/,
    ],
    [
      (c) => {
        c.connections.Y = ['0'];
      },
      /unsupported constant/,
    ],
    [
      (c) => {
        c.connections.Y = [4];
      },
      /multiple drivers/,
    ],
    [
      (c) => {
        c.connections.A = [12];
      },
      /undriven bit/,
    ],
    [
      (c) => {
        c.connections.A = [0];
      },
      /invalid bit/,
    ],
    [
      (c) => {
        c.connections.A = ['2'];
      },
      /invalid bit/,
    ],
    [
      (c) => {
        c.connections.A = [3, 4];
      },
      /single bit/,
    ],
    [
      (c) => {
        c.connections.EN = [2];
      },
      /unexpected field/,
    ],
    [
      (c) => {
        delete c.connections.B;
      },
      /single bit/,
    ],
    [
      (c) => {
        c.port_directions.A = 'output';
      },
      /invalid pin direction/,
    ],
    [
      (c) => {
        c.parameters.A_WIDTH = '0010';
      },
      /A_WIDTH/,
    ],
    [
      (c) => {
        c.parameters.B_SIGNED = '1';
      },
      /B_SIGNED/,
    ],
    [
      (c) => {
        delete c.parameters.Y_WIDTH;
      },
      /Y_WIDTH/,
    ],
    [
      (c) => {
        c.type = '$_AND_';
      },
      /unexpected field/,
    ],
    [
      (c) => {
        c.attributes.src = {};
      },
      /source location/,
    ],
  ];
  for (const [mutate, error] of bad) {
    const json = fixture();
    mutate(json.modules.match.cells.parity);
    assert.throws(() => readYosys(json), error);
  }
  const json = fixture();
  const { cells } = json.modules.match;
  cells.idle = { ...cells.invert, connections: { A: [23], Y: [23] } };
  assert.throws(() => readYosys(json), { code: 'COMBINATIONAL_CYCLE' });
});
