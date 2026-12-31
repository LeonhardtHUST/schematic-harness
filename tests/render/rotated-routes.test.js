import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { drawing, scene, snapshot } from '../../packages/editor/draw.js';
import { index, numberedPins, prepare } from '../../packages/editor/model.js';
import { canvasPython } from '../../packages/render/canvas-python.js';
import { canvasTex } from '../../packages/render/canvas-tex.js';
import { renderSchematic } from '../../packages/render/index.js';
import { metrics } from '../../scripts/measure-routing.mjs';

function diagram(design) {
  const file = design === 'tower2' ? 'siyuan-native/tower' : 'design/' + design + '-indexed';
  return JSON.parse(
    readFileSync(new URL('../../docs/evidence/hdl/' + file + '.design.json', import.meta.url)),
  ).diagram;
}
const ir = diagram('capture16');

function audit(project, view) {
  const pins = index(project);
  const sides = new Map();
  const bodies = project.layout.parts.map(({ id, x, y, rotation, pinOrder }, i) => {
    const [dx, dy] = [
      [1, 0],
      [0, 1],
      [-1, 0],
      [0, -1],
    ][rotation / 90];
    for (const { key, side } of numberedPins(project.ir.components[i], pinOrder))
      sides.set(key, [dx * side, dy * side]);
    const body = view.blocked.find((b) => b.left + b.right === 2 * x && b.top + b.bottom === 2 * y);
    assert.ok(body);
    return { id, ...body };
  });
  const traces = project.layout.wires.map(({ a, b, bends }, i) => {
    const route = view.routes[i];
    const net = pins.get(a).net;
    assert.equal(pins.get(b).net, net);
    const ends = [];
    for (const [key, pad, next] of [
      [a, route[0], route[1]],
      [b, route.at(-1), route.at(-2)],
    ]) {
      if (pins.get(key).junction) continue;
      ends.push(JSON.parse(key)[0]);
      const [dx, dy] = sides.get(key);
      assert.ok((next.x - pad.x) * dx + (next.y - pad.y) * dy > 0, key + ' exits inwards');
    }
    let at = -1;
    for (const bend of bends) {
      at = route.findIndex((pt, j) => j > at && pt.x === bend.x && pt.y === bend.y);
      assert.ok(at >= 0, 'A saved bend disappeared or changed order');
    }
    return { route, net, ends };
  });
  const result = metrics(traces, bodies);
  assert.equal(result.length, result.uniqueLength, 'A wire doubled back over itself');
  for (const key of ['overlaps', 'contacts', 'penetrations', 'ownPenetrations'])
    assert.equal(result[key], 0, key);
  const labels = view.blocked.filter((box) => box.text);
  if (project.ir.source?.sequential_ports) assert.ok(labels.some((b) => b.text === 'NC1'));
  else assert.ok(labels.length);
  for (const label of labels) {
    assert.ok(
      !view.blocked.some(
        (b) =>
          b !== label &&
          b.right > label.left &&
          b.left < label.right &&
          b.bottom > label.top &&
          b.top < label.bottom,
      ),
      label.text + ' overlaps a pad, wire or label',
    );
    if (label.angle) {
      const item = view.items.find((i) => i.text === label.text);
      assert.equal(item.angle, -90);
      assert.ok(view.html.includes(`rotate(-90 ${label.x} ${label.y})`));
      assert.deepEqual([item.x, item.y, item.size], [label.x, label.y, label.w]);
    }
  }
  return result;
}

test('local feedback on a single IC rotates without a detour to its old row', () => {
  for (const [file, count] of [
    ['ads8681w-domains', 1],
    ['sn74hc00n-quad', 3],
  ]) {
    const fixture = new URL('../fixtures/' + file + '.ir.json', import.meta.url);
    const p = prepare({ ir: JSON.parse(readFileSync(fixture)) });
    assert.equal(p.layout.wires.length, count);
    assert.ok(p.layout.wires.every((w) => !w.bends.length));
    for (const angle of [0, 90, 180, 270]) {
      p.layout.parts[0].rotation = angle;
      const result = audit(p, scene(p));
      assert.equal(result.bends, 2 * count);
      assert.equal(result.length, count * (angle % 180 ? 166 : 122));
    }
  }
});

test('all 64 rotations of the three-chip adder keep the fixed junctions and avoid collisions', () => {
  const fixture = new URL('../../docs/evidence/multistage/adder/input.ir.json', import.meta.url);
  const p = prepare({ ir: JSON.parse(readFileSync(fixture)) });
  assert.equal(p.layout.parts.length, 3);
  const saved = structuredClone(p.layout.junctions);
  assert.ok(saved.length > 0);
  for (let pattern = 0; pattern < 4 ** 3; pattern++) {
    for (const [i, part] of p.layout.parts.entries())
      part.rotation = (Math.floor(pattern / 4 ** i) % 4) * 90;
    audit(p, scene(p));
    assert.deepEqual(p.layout.junctions, saved);
  }
});

test('capture16 keeps both pin exits and every bus tap when packages rotate', () => {
  const p = prepare({ ir });
  assert.equal(p.layout.parts.length, 47);
  assert.ok(p.layout.junctions.length > 0);
  for (const rotation of [0, 90, 180, 270]) {
    for (const part of p.layout.parts) part.rotation = rotation;
    const before = structuredClone(p);
    const view = scene(p);
    audit(p, view);
    if (rotation % 180)
      assert.ok(view.items.some((i) => i.text?.startsWith('data_') && i.angle === -90));
    assert.deepEqual(p, before);
    const reversed = structuredClone(p);
    for (const wire of reversed.layout.wires) {
      [wire.a, wire.b] = [wire.b, wire.a];
      wire.bends.reverse();
    }
    assert.deepEqual(
      scene(reversed).routes,
      view.routes.map((r) => r.toReversed()),
    );
    const taps = view.items.filter((item) => item.fill === '#08796b' && item.r === 5);
    assert.deepEqual(
      taps.map(({ x, y }) => [x, y]),
      p.layout.junctions.map(({ x, y }) => [x, y]),
    );
  }
});

test('a compact tower retains direct junctions, long nets and both banks of U1', () => {
  const p = prepare({ ir: diagram('tower2') });
  assert.ok(
    p.layout.wires.some((w) => !w.bends.length && w.a.startsWith('j') && w.b.includes('U1')),
  );
  for (const rotation of [0, 90, 180, 270]) {
    p.layout.parts[0].rotation = rotation;
    const view = scene(p);
    audit(p, view);
  }
  // The slot between out_1, NC7 and the vertical lead is only 44 units wide.
  for (const [i, part] of p.layout.parts.entries()) part.rotation = ((i + 1) % 4) * 90;
  audit(p, scene(p));
});

for (const [design, count, offset] of [
  ['panel3', 44, 0],
  ['capture32', 92, 1],
])
  test(design + ' can mix four package orientations on one set of buses', () => {
    const p = prepare({ ir: diagram(design) });
    assert.equal(p.layout.parts.length, count);
    for (const [i, part] of p.layout.parts.entries()) part.rotation = ((i + offset) % 4) * 90;
    audit(p, scene(p));
  });

if (process.env.SCHEMATIC_TEST_ROTATIONS === '1') {
  test('every independent rotation of all six packages in the compact tower', () => {
    const p = prepare({ ir: diagram('tower2') });
    assert.equal(p.layout.parts.length, 6);
    for (let pattern = 0; pattern < 4 ** 6; pattern++) {
      for (const [i, part] of p.layout.parts.entries())
        part.rotation = (Math.floor(pattern / 4 ** i) % 4) * 90;
      audit(p, scene(p));
    }
  });
  for (const name of [
    'capture16',
    'capture24',
    'capture32',
    'capture34',
    'edge34',
    'toggle128',
    'duo64',
    'tower2',
    'tower8',
    'tower16',
    'tower24',
    'tower32',
    'tower33',
    'rack4',
    'rack8',
    'rack12',
    'rack16',
    'panel3',
    'panel12',
  ])
    test(name + ' keeps all leads and labels clear in nine orientations', () => {
      const p = prepare({ ir: diagram(name) });
      p.layout.parts[0].rotation = 90;
      audit(p, scene(p));
      for (let offset = 0; offset < 4; offset++) {
        for (const part of p.layout.parts) part.rotation = offset * 90;
        audit(p, scene(p));
        for (const [i, part] of p.layout.parts.entries()) part.rotation = ((i + offset) % 4) * 90;
        audit(p, scene(p));
      }
    });
}

test('a rotated U1 and a hand-edited bend survive save, reload and all three exports', () => {
  const p = prepare({ ir });
  p.layout.parts[0].rotation = 90;
  const first = p.layout.wires[0];
  const bend = { x: first.bends[0].x - 9, y: first.bends[0].y + 11 };
  first.bends.unshift(bend);
  const saved = JSON.stringify(p);
  const restored = prepare(JSON.parse(saved));
  const view = scene(restored);
  assert.ok(view.routes[0].some(({ x, y }) => x === bend.x && y === bend.y));
  assert.deepEqual(scene(restored, { selected: new Set(['U1']) }).routes, view.routes);
  const svg = snapshot(restored, view);
  const geometry = drawing(restored, view);
  for (const backend of ['svg', 'circuitikz', 'schemdraw']) {
    const result = renderSchematic(ir, { backend, layout: restored.layout });
    assert.ok(result.svg === svg, backend + ' SVG mismatch');
    if (backend === 'circuitikz') assert.ok(result.source === canvasTex(geometry));
    if (backend === 'schemdraw') assert.ok(result.source === canvasPython(geometry));
  }
  assert.equal(JSON.stringify(restored), saved);
});

test('an explicit bend directly ahead of a rotated pad stays on the original lead', () => {
  const p = prepare({ ir });
  p.layout.parts[0].rotation = 90;
  const wire = p.layout.wires[0];
  const pad = scene(p).routes[0][0];
  const manual = { x: pad.x, y: pad.y - 16 };
  wire.bends.unshift(manual);
  assert.deepEqual(scene(p).routes[0].slice(0, 2), [pad, manual]);
  [wire.a, wire.b] = [wire.b, wire.a];
  wire.bends.reverse();
  assert.deepEqual(scene(p).routes[0].slice(-2), [manual, pad]);
});
