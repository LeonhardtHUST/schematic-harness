import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { devices, add, prepare, connect, cut, remove, pins, rename } from './model.js';
import { snapshot } from './draw.js';
import { validateIR } from '../core/data.js';
const ir = JSON.parse(
  readFileSync(
    new URL('../../spec/dsh-schematic-spec/examples/rc-verified.ir.json', import.meta.url),
  ),
);
function blank() {
  return prepare({ ir: { ...ir, components: [], nets: {} } });
}
test('All palette devices are editable without invented connections', () => {
  const p = blank();
  devices.forEach((d, i) => add(p, d, { x: i * 300, y: 0 }));
  assert.equal(p.ir.components.length, 23);
  assert.equal(p.ir.components.at(-1).value, 'SN74HC74N');
  assert.equal(pins(p.ir.components.at(-1)).length, 14);
  assert.deepEqual(
    p.ir.components
      .filter((c) => c.device_kind === 'logic_gate_ic')
      .map((c) => [c.value, pins(c).length]),
    ['00', '02', '04', '08', '32', '86'].map((model) => ['SN74HC' + model + 'N', 14]),
  );
  assert.equal(validateIR(p.ir).valid, true);
  assert.equal(p.ir.components.flatMap(pins).filter((t) => t.net !== null).length, 0);
  assert.equal(p.layout.wires.length, 0);
  const svg = snapshot(p);
  assert.doesNotMatch(svg, /NaN|undefined|data-pin/);
  for (const part of p.ir.components) assert.match(svg, new RegExp(part.id));
});
test('Moving, rotating and hostile layout cannot change the IR or inject SVG', () => {
  const p = prepare({
    ir,
    layout: { parts: [{ id: 'V1', x: 0, y: 0, rotation: 90 }], wires: [{ a: 'bad', b: 'bad' }] },
  });
  assert.deepEqual(p.ir, ir);
  assert.equal(p.layout.wires.length, 3);
  p.ir.components[0].value = '</text><script>alert(1)</script>';
  assert.doesNotMatch(snapshot(p), /<script/);
  assert.deepEqual(prepare(p), p);
});
test('Cut isolates a branch unless another explicit route remains', () => {
  const p = blank();
  for (let i = 0; i < 4; i++) add(p, devices[0], { x: 0, y: 0 });
  const [a, b, c, d] = p.ir.components.map((part) => pins(part)[0].key);
  connect(p, a, b);
  connect(p, c, d);
  assert.throws(() => connect(p, b, c));
  connect(p, b, c, [], true);
  connect(p, d, a);
  cut(p, 3);
  const nets = () => p.ir.components.map((part) => part.terminals[1]);
  assert.equal(new Set(nets()).size, 1);
  cut(p, 2);
  assert.deepEqual(nets(), ['N1', 'N1', 'N2', 'N2']);
  rename(p, 'N2', 'SIG');
  assert.deepEqual(nets(), ['N1', 'N1', 'SIG', 'SIG']);
  assert.throws(() => rename(p, 'SIG', '__proto__'));
  remove(p, new Set(['R1']));
  assert.equal(p.layout.wires.length, 1);
  assert.equal(nets()[0], null);
});

import { branch } from './model.js';
import { scene } from './draw.js';
test('Explicit branch preserves existing net; a cut isolates the branch', () => {
  const p = blank();
  for (let i = 0; i < 3; i++) add(p, devices[0], { x: 300 * i, y: i === 2 ? 200 : 0 });
  const [a, b, c] = p.ir.components.map((part) => pins(part)[1].key);
  connect(p, a, b);
  branch(p, 0, scene(p).routes[0], { x: 200, y: 90 }, c);
  assert.deepEqual(p.layout.junctions, [{ id: 'j1', x: 200, y: 90, net: 'N1' }]);
  assert.equal(p.ir.components[2].terminals[2], 'N1');
  assert.deepEqual(prepare(p), p);
  rename(p, 'N1', 'OUT');
  assert.equal(p.layout.junctions[0].net, 'OUT');
  cut(p, 2);
  assert.equal(p.ir.components[2].terminals[2], null);
  assert.equal(p.ir.components[0].terminals[2], 'OUT');
  assert.equal(p.ir.components[1].terminals[2], 'OUT');
  assert.deepEqual(prepare(p), p);
});
test('only finite manual offsets survive document and clipboard round trips', () => {
  const labels = { ref: { x: -20, y: 50 }, value: { x: 300, y: -7 } };
  const p = prepare({ ir, layout: { parts: [{ id: 'R1', x: 45, y: 32, labels }] } });
  const resistor = p.layout.parts.find((q) => q.id === 'R1');
  assert.deepEqual(resistor.labels, labels);
  assert.deepEqual(prepare(JSON.parse(JSON.stringify(p))), p);
  resistor.labels.value.y = Infinity;
  resistor.labels.extra = { x: 22, y: 23 };
  resistor.labels.ref.inject = 'x';
  assert.deepEqual(prepare(p).layout.parts.find((q) => q.id === 'R1').labels, { ref: labels.ref });
  assert.deepEqual(p.ir, ir);
});
