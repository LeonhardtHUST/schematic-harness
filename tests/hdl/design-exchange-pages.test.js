import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { checkLogical, fileReference, projectLogical } from '../../packages/hdl/design-exchange.js';

const read = (name) =>
  readFileSync(new URL('../../examples/design-exchange/' + name, import.meta.url));
const files = Object.fromEntries(
  ['input.ir.json', 'interface.json', 'identity.json'].map((name) => [
    name,
    read('adder-pages/' + name),
  ]),
);
const encode = (value) => Buffer.from(JSON.stringify(value, null, 2) + '\n');

function rebind(ir, ids = JSON.parse(files['identity.json'])) {
  const input = encode(ir);
  ids.irSha256 = fileReference('input.ir.json', input).sha256;
  return { ...files, 'input.ir.json': input, 'identity.json': encode(ids) };
}

test('the three-sheet variant preserves the adder wiring, including all DNP and unused pins', async () => {
  const { logical, ir } = await projectLogical(files);
  const bytes = read('adder-pages/logical.json');
  checkLogical(JSON.parse(bytes), logical);
  assert.deepEqual(encode(logical), bytes);
  assert.equal(
    fileReference('logical.json', bytes).sha256,
    '18b0825d44a2d9abb77383991d0dde641b90fbeb06229ae594ef1c2ea443dccc',
  );
  assert.equal(logical.designId, 'nand-adder-pages');
  assert.deepEqual(logical.proofs, []);

  const original = JSON.parse(read('adder/logical.json'));
  const sheets = ['sheet-xor', 'sheet-sum', 'sheet-carry'];
  assert.deepEqual(
    logical.packages,
    original.packages.map((pkg, i) => ({
      ...pkg,
      sheetInstanceId: sheets[i],
      population: pkg.componentId === 'U2' ? 'dnp' : 'fitted',
    })),
  );
  const hidden = ['pkg-1.7', 'pkg-1.14', 'pkg-2.7', 'pkg-2.14'];
  assert.deepEqual(
    logical.terminals,
    original.terminals.map((t) => (hidden.includes(t.id) ? { ...t, visibility: 'hidden' } : t)),
  );
  assert.deepEqual(logical.nets, original.nets);

  const page = new Map(logical.packages.map((pkg) => [pkg.componentId, pkg.sheetInstanceId]));
  const crossSheetNets = [];
  for (const wire of ir.observations.wires) {
    const pages = new Set(wire.pins.map((pin) => page.get(pin.split('.')[0])));
    if (pages.size > 1) crossSheetNets.push(wire.net_labels[0]);
    assert.equal(wire.label_scope, pages.size > 1 ? 'drawing' : [...pages][0]);
  }
  assert.deepEqual(crossSheetNets.sort(), ['GND', 'NAB', 'NXC', 'VCC', 'X']);
});

test('the projection rejects a changed page, missing DNP pin, hidden rail edits and old receipts', async () => {
  const { logical } = await projectLogical(files);
  for (const edit of [
    (s) => (s.packages[1].sheetInstanceId = 'sheet-xor'),
    (s) => (s.terminals = s.terminals.filter((t) => t.id !== 'pkg-2.11')),
    (s) => (s.terminals.find((t) => t.id === 'pkg-2.14').visibility = 'unspecified'),
    (s) => (s.proofs = JSON.parse(read('adder/logical.verified.json')).proofs),
  ]) {
    const changed = structuredClone(logical);
    edit(changed);
    assert.throws(() => checkLogical(changed, logical), /projection or evidence/);
  }
});

test('unused U3 outputs cannot share a net even when both wire and identity tables agree', async () => {
  const ir = JSON.parse(files['input.ir.json']);
  const ids = JSON.parse(files['identity.json']);
  ir.components.find((c) => c.id === 'U3').terminals['8'] = 'NC1';
  const { wires } = ir.observations;
  wires.find((w) => w.id === 'w_nc1').pins.push('U3.8');
  ir.observations.wires = wires.filter((w) => w.id !== 'w_nc2');
  delete ir.nets.NC2;
  ids.nets = ids.nets.filter((n) => n.name !== 'NC2');
  await assert.rejects(projectLogical(rebind(ir, ids)), /NC1: multiple drivers U3\.B and U3\.C/);
});

test('cross-sheet connections require one complete observation per net, even after rebinding the IR', async () => {
  const split = (variant) => (wires, x) => {
    const second = { id: 'w_x2', net_labels: ['X'], pins: x.pins.splice(1) };
    if (variant === 'separate scopes') {
      x.label_scope = 'sheet-xor';
      second.label_scope = 'sheet-sum';
    } else delete x.label_scope;
    if (variant === 'empty second wire') second.pins = [];
    wires.push(second);
  };
  const incomplete = /one complete, labelled wire/;
  for (const [edit, reason] of [
    [(wires) => wires.find((w) => w.id === 'w_gnd').pins.splice(1, 1), /observed pin: U2\.7/],
    [(_, x) => delete x.net_labels, incomplete],
    [split('separate scopes'), incomplete],
    [split('same scope'), incomplete],
    [split('empty second wire'), incomplete],
    [(_, x) => (x.pins = []), incomplete],
    [(_, x) => x.pins.push('U2.4'), /Repeated observed pin: U2\.4/],
    [(wires) => wires.pop(), /Missing observed wire: NC3/],
  ]) {
    const ir = JSON.parse(files['input.ir.json']);
    const { wires } = ir.observations;
    edit(
      wires,
      wires.find((w) => w.id === 'w_x'),
    );
    await assert.rejects(projectLogical(rebind(ir)), reason);
  }
});
