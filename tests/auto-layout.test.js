import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { index, prepare, numberedPins } from '../packages/editor/model.js';
import { scene } from '../packages/editor/draw.js';

function example(name) {
  return JSON.parse(readFileSync(new URL('./fixtures/' + name + '.ir.json', import.meta.url)));
}

function routes(ir) {
  const before = structuredClone(ir);
  const p = prepare({ ir });
  assert.deepEqual(p.ir, before);
  assert.deepEqual(ir, before);
  assert.deepEqual(prepare(p), p);
  const ends = index(p);
  for (const { a, b } of p.layout.wires) {
    assert.ok(ends.get(a).net);
    assert.equal(ends.get(a).net, ends.get(b).net);
  }
  const { routes } = scene(p);
  const segments = routes.flatMap((route) => route.slice(1).map((b, i) => [route[i], b]));
  for (const [a, b] of segments) {
    assert.ok(a.x === b.x || a.y === b.y);
    if (a.y !== b.y) continue;
    for (const [c, d] of segments) {
      if (c.x !== d.x) continue;
      const crosses = (c.x - a.x) * (c.x - b.x) < 0 && (a.y - c.y) * (a.y - d.y) < 0;
      assert.equal(crosses, false);
    }
  }
  return { p, routes };
}

for (const name of ['opamp-inverting', 'opamp-noninverting']) {
  test(name + ' feeds back on the input side with one explicit tap', () => {
    const ir = example(name);
    const { p, routes: paths } = routes(ir);
    const [amp, input, feedback] = p.layout.parts;
    assert.equal(feedback.x, amp.x);
    assert.ok(feedback.y > amp.y);
    assert.ok(input.x < amp.x);
    assert.equal(p.layout.junctions.length, 1);
    const [tap] = p.layout.junctions;
    assert.equal(tap.net, ir.components[0].terminals.IN_MINUS);
    assert.equal(input.y, tap.y);
    assert.equal(
      paths.reduce((n, path) => n + path.length - 2, 0),
      3,
    );
    feedback.y += 37;
    assert.deepEqual(prepare(p), p);
  });
}
test('feedback follows renamed terminals and swapped passive ends even when the amp is last', () => {
  const ir = example('opamp-inverting');
  const [amp, input, feedback] = ir.components;
  const net = amp.terminals.IN_MINUS;
  ir.nets.SUM = ir.nets[net];
  delete ir.nets[net];
  for (const [i, component] of ir.components.entries()) {
    component.id = 'X' + i;
    for (const [key, value] of Object.entries(component.terminals))
      if (value === net) component.terminals[key] = 'SUM';
  }
  ir.observations.wires = [];
  ir.components.reverse();
  [feedback.terminals[1], feedback.terminals[2]] = [feedback.terminals[2], feedback.terminals[1]];
  const { p } = routes(ir);
  assert.equal(p.layout.junctions[0].net, 'SUM');
  assert.equal(p.layout.parts.find((part) => part.id === feedback.id).rotation, 0);
  assert.equal(p.layout.parts.find((part) => part.id === input.id).y, p.layout.junctions[0].y);
});
test('two independent pull-ups share a straight rail above the IC', () => {
  const ir = example('lm393p-pullups');
  const { p, routes: paths } = routes(ir);
  const [chip, a, b] = p.layout.parts;
  assert.ok(a.x < chip.x && chip.x < b.x);
  assert.equal(a.y, b.y);
  assert.ok(a.y < chip.y);
  assert.deepEqual(paths.map((path) => path.length).sort(), [2, 3, 3]);
  assert.equal(p.layout.junctions.length, 0);
});

for (const name of ['sn74hc00n-quad', 'ads8681w-domains']) {
  test(name + ' places repeated nets on adjacent pins without changing physical numbers', () => {
    const ir = example(name);
    const p = prepare({ ir });
    const [chip] = ir.components;
    const [part] = p.layout.parts;
    const pins = numberedPins(chip, part.pinOrder);
    for (const t of pins) {
      const paired = pins.find((u) => u.net === t.net && u !== t);
      if (!paired) continue;
      assert.equal(t.side, paired.side);
      assert.equal(Math.abs(t.y - paired.y), 26);
    }
    const old = numberedPins(chip);
    for (const i of [0, pins.length / 2 - 1, pins.length / 2, pins.length - 1]) {
      if (old[i].field !== 'terminals') assert.equal(pins[i].name, old[i].name);
    }
    assert.deepEqual(p.ir, ir);
    assert.deepEqual(prepare(p), p);
    const reordered = part.pinOrder;
    p.layout.wires = [];
    part.rotation = 90;
    assert.deepEqual(prepare(p).layout.parts[0].pinOrder, reordered);
    for (const bad of [
      reordered.slice(1),
      reordered.map(Number),
      reordered.map(() => reordered[0]),
      [...reordered.slice(1), '999'],
    ]) {
      part.pinOrder = bad;
      assert.equal(prepare(p).layout.parts[0].pinOrder, undefined);
    }
  });
}
