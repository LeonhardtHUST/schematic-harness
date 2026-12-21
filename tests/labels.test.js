import test from 'node:test';
import assert from 'node:assert/strict';
import { arrange, box } from '../packages/editor/labels.js';
import { scene, bounds, snapshot } from '../packages/editor/draw.js';
import { prepare, devices, add } from '../packages/editor/model.js';

const r = { id: 'R1', value: '1 kΩ', x: 0, y: 0, w: 28, h: 10 };
test('horizontal fields align left, then right; a wire above moves both below', () => {
  const [ref, value] = arrange([r], [], []);
  assert.equal(ref.left, -28);
  assert.equal(value.left, -28);
  assert.ok(ref.bottom <= -16 && value.top >= 16);
  const right = arrange([r], [], [box(-27, -25, 2, 10)]);
  assert.ok(right.every((f) => f.right === 28));
  const below = arrange([r], [], [box(0, -25, 220, 2)]);
  assert.ok(below[0].top > 0 && below[0].bottom < below[1].top);
});
test('vertical fields move together to the left if a neighbour occupies the right', () => {
  const vertical = { ...r, w: 10, h: 28, vertical: true };
  const pair = arrange([vertical], [], []);
  assert.ok(pair.every((f) => f.left === 16));
  const left = arrange([vertical], [], [box(40, 0, 40, 20)]);
  assert.ok(left.every((f) => f.right === -16));
});
test('manual fields have priority and extend export bounds without changing the circuit', () => {
  const p = prepare({ ir: { components: [], nets: {} } });
  add(p, devices[10], { x: 0, y: 0 });
  const ir = structuredClone(p.ir);
  p.layout.parts[0].labels = { value: { x: 500, y: -480 } };
  p.layout.parts[0].rotation = 90;
  const { html } = scene(p, { selected: new Set() });
  assert.match(html, /data-label="ref" data-index="0"/);
  assert.match(html, /data-label="value" data-index="0" x="500" y="-480"[^>]*>SN74HC00N<\/text>/);
  const [x, y, w] = bounds(p);
  assert.ok(x + w > 550 && y < -490);
  assert.deepEqual(p.ir, ir);
  const svg = snapshot(p);
  assert.match(svg, /JetBrains Maple Mono/);
  assert.doesNotMatch(svg, /data-label|\u00b7/);
});
test('fixed offsets reserve space even for devices visited later', () => {
  const [ref, , fixed] = arrange(
    [r, { ...r, id: 'R2', x: 100, labels: { ref: { x: -114, y: -27 } } }],
    [],
    [],
  );
  assert.equal(fixed.x, -14);
  assert.ok(ref.left > fixed.right || ref.top > fixed.bottom || ref.bottom < fixed.top);
});

test('a declared loop opens with vertical side branches, preserving authored values and layout', () => {
  const components = [
    {
      id: 'V1',
      type: 'energy.dc_voltage_source',
      terminals: { 1: 'A', 2: 'G' },
      spice_value: 'DC 5',
    },
    { id: 'C1', type: 'passive.capacitor', terminals: { 1: 'B', 2: 'G' }, value: '0.000001 F' },
    { id: 'R1', type: 'passive.resistor', terminals: { 1: 'B', 2: 'A' }, value: '1000 Ω' },
  ];
  const ir = { components, nets: { A: {}, B: {}, G: {} } };
  const project = prepare({ ir });
  assert.deepEqual(
    project.layout.parts.map((p) => p.rotation),
    [90, 90, 180],
  );
  const { html, routes } = scene(project);
  for (const label of ['1 kΩ', '1 µF', '5 V', 'A', 'B', 'G'])
    assert.equal(html.split('>' + label + '</text>').length, 2);
  assert.ok(routes.every((w) => w.length <= 4));
  assert.deepEqual(project.ir, ir);
  project.layout.parts[1].x = 900;
  assert.deepEqual(prepare(project), project);
  components[1].terminals[1] = null;
  const open = prepare({ ir });
  assert.ok(open.layout.parts.every((p) => p.rotation === 0));
  assert.deepEqual(open.ir, ir);
});
