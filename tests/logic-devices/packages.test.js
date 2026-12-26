import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { checkPackage, extractLogic } from '../../packages/logic-devices/index.js';
import { evaluateLogic } from '../../packages/logic/index.js';

const load = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const adder = () => load('../../docs/evidence/multistage/adder/input.ir.json');
const single = () => load('../fixtures/sn74hc00n-quad.ir.json');
const contract = {
  module: 'adder',
  inputs: ['A', 'B', 'CIN'],
  outputs: ['SUM', 'COUT'],
  ground: 'GND',
  power: 'VCC',
  unused: ['U3.B', 'U3.C', 'U3.D'],
};

// Update the observation too. Stale evidence should fail earlier than gate evaluation.
function reconnect(ir, component, pin, net) {
  const chip = ir.components.find(({ id }) => id === component);
  const wires = ir.observations.wires;
  const ref = component + '.' + pin;
  const old = wires.find((wire) => wire.pins.includes(ref));
  old.pins.splice(old.pins.indexOf(ref), 1);
  wires.find((wire) => wire.net_labels.includes(net)).pins.push(ref);
  const terminals = Object.hasOwn(chip.terminals, pin)
    ? chip.terminals
    : chip.power_unit_connections;
  terminals[pin] = net;
}

function counterexamples(logic) {
  const failures = [];
  for (let i = 0; i < 8; i++) {
    const A = i >> 2,
      B = (i >> 1) & 1,
      CIN = i & 1;
    const { SUM, COUT } = evaluateLogic(logic, { A, B, CIN });
    const total = A + B + CIN;
    if (SUM !== total % 2 || COUT !== Math.floor(total / 2))
      failures.push([String(A) + B + CIN, SUM, COUT]);
  }
  return failures;
}

test('the real full adder preserves every package unit and evaluates by net dependencies', () => {
  const ir = adder();
  const result = checkPackage(ir, contract);
  const { logic, origins } = result;
  assert.deepEqual(ir, adder());
  assert.equal(logic.nodes.filter(({ op }) => op === 'nand').length, 12);
  assert.deepEqual(logic.nodes.find(({ id }) => id === 'U3.A').args, ['U1.A', 'U2.A']);
  assert.deepEqual(origins['U3.A'], {
    component: 'U3',
    unit: 'A',
    device: 'SN74HC00N',
    pins: { A: '1', B: '2', Y: '3' },
    inputNets: ['NAB', 'NXC'],
    net: 'COUT',
  });
  assert.deepEqual(origins.GND, { net: 'GND' });
  assert.deepEqual(counterexamples(logic), []);
  ir.components.reverse();
  ir.observations.wires.reverse();
  for (const chip of ir.components)
    chip.package_units = Object.fromEntries(Object.entries(chip.package_units).reverse());
  assert.deepEqual(checkPackage(ir, contract), result);
  // Editing an origin must not mutate the IR or the trusted pin table.
  origins['U3.A'].pins.A = '99';
  assert.equal(checkPackage(ir, contract).origins['U3.A'].pins.A, '1');
});

test('U3.2 to NAB preserves package constraints and breaks exactly two carries', () => {
  const ir = adder();
  reconnect(ir, 'U3', '2', 'NAB');
  const { logic } = checkPackage(ir, contract);
  assert.deepEqual(counterexamples(logic), [
    ['011', 0, 0],
    ['101', 0, 0],
  ]);
});

test('U3.4 high changes a constant input but only the package rule catches it', () => {
  const ir = adder();
  reconnect(ir, 'U3', '4', 'VCC');
  const { logic } = extractLogic(ir, contract);
  assert.ok(logic.nodes.some(({ op }) => op === 'one'));
  assert.deepEqual(counterexamples(logic), []);
  assert.throws(() => checkPackage(ir, contract), /U3\.4: unused input/);
});

test('exchanging symmetric NAND inputs changes origins but preserves both outputs', () => {
  const ir = adder();
  reconnect(ir, 'U3', '1', 'NXC');
  reconnect(ir, 'U3', '2', 'NAB');
  const { logic, origins } = checkPackage(ir, contract);
  assert.deepEqual(origins['U3.A'].inputNets, ['NXC', 'NAB']);
  assert.deepEqual(counterexamples(logic), []);
});

test('independent single-chip fixture and renamed interface work with five inputs', () => {
  const inputs = ['IN_A', 'IN_B', 'IN_C', 'IN_D', 'IN_E'];
  const { logic } = checkPackage(single(), {
    ...contract,
    module: 'cascade',
    inputs,
    outputs: ['OUT'],
    unused: [],
  });
  for (let n = 0; n < 32; n++) {
    const bits = inputs.map((_, i) => (n >> i) & 1);
    const values = Object.fromEntries(inputs.map((name, i) => [name, bits[i]]));
    assert.deepEqual(evaluateLogic(logic, values), { OUT: bits.reduce((x, y) => 1 - x * y) });
  }
});

test('only disconnected outputs may be declared unused and all must be accounted for', () => {
  for (const [unused, diagnostic] of [
    [['U3.Z'], /unknown/],
    [['U3.B', 'U3.B'], /duplicate/],
    [['U3.B', 'U3.C'], /U3\.D: undeclared unused/],
    [['U1.A', ...contract.unused], /U1\.A: unused output drives NAB/],
    [['U3.A', ...contract.unused], /U3\.A: unused output drives COUT/],
  ])
    assert.throws(() => checkPackage(adder(), { ...contract, unused }), diagnostic);
});

test('rejects defective and contradictory package declarations before conversion', () => {
  for (const [mutate, diagnostic] of [
    [
      (chip) => {
        chip.value = 'SN74HC00D';
      },
      /unsupported digital device/,
    ],
    [
      (chip) => {
        chip.type = 'logic_basic.or';
      },
      /unsupported digital device/,
    ],
    [
      (chip) => {
        chip.package_units.A.Y = '2';
      },
      /U1\.A: invalid/,
    ],
    [
      (chip) => {
        chip.package_units.A.Z = '4';
      },
      /U1\.A: invalid/,
    ],
    [
      (chip) => {
        chip.required_supply_pins = ['14'];
      },
      /supply pins/,
    ],
    [
      (chip) => {
        chip.terminals['4'] = null;
      },
      /U1\.4: unconnected pin/,
    ],
    [
      (chip) => {
        chip.terminals['15'] = 'N1';
      },
      /12 signal pins/,
    ],
    [
      (chip) => {
        chip.terminals['2'] = 'A';
      },
      /semantic nets conflict/,
    ],
    [
      (chip) => {
        chip.model = { type: 'custom' };
      },
      /unsupported digital device/,
    ],
    [
      (chip) => {
        chip.pins_unobserved = ['3'];
      },
      /unresolved schematic/,
    ],
  ]) {
    const ir = adder();
    mutate(ir.components[0]);
    assert.throws(() => extractLogic(ir, contract), diagnostic);
  }
});

test('unreviewed and uncertain schematics cannot enter extraction', () => {
  const ir = adder();
  ir.source.kind = 'scan';
  assert.throws(() => extractLogic(ir, contract), /unreviewed/);
  ir.read_status = 'provisional';
  assert.throws(() => extractLogic(ir, contract), /unreviewed/);
  ir.read_status = 'author-confirmed';
  assert.deepEqual(counterexamples(checkPackage(ir, contract).logic), []);
  ir.uncertainties.push({ target: 'U3.1', question: 'pin number?' });
  assert.throws(() => extractLogic(ir, contract), /unresolved/);
});

test('detects electrical faults including cycles in idle units', () => {
  for (const [pin, dest, diagnostic] of [
    ['7', 'VCC', /U3\.7: expected GND/],
    ['14', 'GND', /U3\.14: expected VCC/],
    ['3', 'SUM', /SUM: multiple drivers/],
    ['6', 'NC2', /NC2: multiple drivers/],
    ['6', 'GND', /GND: multiple drivers/],
    ['6', 'A', /A: multiple drivers/],
    ['4', 'NC1', /U3\.B -> U3\.B/],
  ]) {
    const ir = adder();
    reconnect(ir, 'U3', pin, dest);
    assert.throws(() => extractLogic(ir, contract), diagnostic);
  }
});

test('requires declared distinct supplies and explicit drivers', () => {
  const partial = { ...contract };
  delete partial.ground;
  assert.throws(() => extractLogic(adder(), partial), /missing digital interface field ground/);
  for (const [change, diagnostic] of [
    [{ extra: true }, /unknown digital interface field extra/],
    [{ inputs: ['A', 'CIN'] }, /U1\.2: undriven net B/],
    [{ outputs: ['missing'] }, /undeclared interface net missing/],
    [{ outputs: ['SUM', 'B'] }, /distinct/],
    [{ ground: 'VCC' }, /distinct/],
  ])
    assert.throws(() => extractLogic(adder(), { ...contract, ...change }), diagnostic);
});

// Pin roles in numerical order from the TI PDIP-14 tables. Drive each gate
// with its own signals so crossed channels cannot pass the truth table.
const quad = 'AA AB AY BA BB BY GND CY CA CB DY DA DB VCC';
const nor = 'AY AA AB BY BA BB GND CA CB CY DA DB DY VCC';
const hex = 'AA AY BA BY CA CY GND DY DA EY EA FY FA VCC';
for (const [part, op, roles, expected] of [
  ['00', 'nand', quad, [1, 1, 1, 0]],
  ['02', 'nor', nor, [1, 0, 0, 0]],
  ['04', 'not', hex, [1, 0]],
  ['08', 'and', quad, [0, 0, 0, 1]],
  ['32', 'or', quad, [0, 1, 1, 1]],
  ['86', 'xor', quad, [0, 1, 1, 0]],
]) {
  test(`SN74HC${part}N physical pin roles and independent truth table`, () => {
    const ir = single();
    const [chip] = ir.components;
    chip.type = 'logic_basic.' + op;
    chip.value = 'SN74HC' + part + 'N';
    chip.package_units = {};
    chip.terminals = {};
    const inputs = [],
      outputs = [];
    const signals = roles.split(' ');
    ir.nets = Object.fromEntries(signals.map((net) => [net, { origin: 'generated' }]));
    ir.observations.wires = signals.map((net, i) => {
      const pin = String(i + 1);
      if (net !== 'GND' && net !== 'VCC') {
        const [unit, role] = net;
        (chip.package_units[unit] ??= {})[role] = pin;
        chip.terminals[pin] = net;
        (role === 'Y' ? outputs : inputs).push(net);
      }
      return { id: 'w_' + pin, pins: ['U1.' + pin], net_labels: [net] };
    });
    const { logic } = checkPackage(ir, { ...contract, inputs, outputs, unused: [] });
    for (let i = 0; i < expected.length; i++) {
      const values = Object.fromEntries(
        inputs.map((name, j) => {
          const code = (i + Math.floor(j / (op === 'not' ? 1 : 2))) % expected.length;
          return [name, name.endsWith('B') ? code >> 1 : code & 1];
        }),
      );
      const result = evaluateLogic(logic, values);
      for (const [index, name] of outputs.entries())
        assert.equal(result[name], expected[(i + index) % expected.length]);
    }
  });
}
