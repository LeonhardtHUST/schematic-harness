import assert from 'node:assert/strict';
import test from 'node:test';
import { drawing, scene, snapshot } from '../../packages/editor/draw.js';
import { index, prepare } from '../../packages/editor/model.js';
import { importVerilog } from '../../packages/hdl/import.js';
import { canvasPython } from '../../packages/render/canvas-python.js';
import { canvasTex } from '../../packages/render/canvas-tex.js';
import { renderSchematic } from '../../packages/render/index.js';
import { fanoutGates, mixedGates } from '../../scripts/check-symbols.mjs';
import { metrics } from '../../scripts/measure-routing.mjs';

const rotations = [0, 90, 180, 270];

function pair(gate) {
  const { ir } = importVerilog(
    gate === 'not'
      ? 'module pair(input A,output Z); wire Q; not(Q,A); not(Z,Q); endmodule'
      : `module pair(input A,B,C,output Z); wire Q; ${gate}(Q,A,B); ${gate}(Z,Q,C); endmodule`,
    'gates',
  );
  return prepare({ ir });
}

function audit(p, moved = new Map()) {
  const view = scene(p);
  const pins = index(p);
  const bodies = p.layout.parts.map(({ id, x, y }) => {
    const body = view.blocked.find((b) => b.left + b.right === 2 * x && b.top + b.bottom === 2 * y);
    assert.ok(body);
    return { id, ...body };
  });
  const traces = p.layout.wires.map(({ a, b, bends }, i) => {
    const route = view.routes[i];
    const ends = [];
    for (const [key, pad, next] of [
      [a, route[0], route[1]],
      [b, route.at(-1), route.at(-2)],
    ]) {
      if (pins.get(key).junction) continue;
      const [id, , pin] = JSON.parse(key);
      const part = p.layout.parts.find((c) => c.id === id);
      const [dx, dy] = [
        [1, 0],
        [0, 1],
        [-1, 0],
        [0, -1],
      ][part.rotation / 90];
      const side = pin === 'Y' ? 1 : -1;
      assert.equal((pad.x - part.x) * dx + (pad.y - part.y) * dy, 60 * side);
      assert.ok(((next.x - pad.x) * dx + (next.y - pad.y) * dy) * side > 0, key);
      ends.push(id);
    }
    let at = -1;
    for (const bend of bends) {
      const expected = moved.get(bend) ?? bend;
      at = route.findIndex((pt, j) => j > at && pt.x === expected.x && pt.y === expected.y);
      assert.ok(at >= 0, 'lost or reordered bend');
    }
    assert.equal(pins.get(a).net, pins.get(b).net);
    return { route, net: pins.get(a).net, ends };
  });
  const m = metrics(traces, bodies);
  // Two destinations can share a trunk. No individual wire may double back.
  if (m.length !== m.uniqueLength)
    for (const trace of traces) {
      const single = metrics([trace]);
      assert.equal(single.length, single.uniqueLength, 'a wire doubled back');
    }
  for (const key of ['contacts', 'overlaps', 'ownPenetrations', 'penetrations'])
    assert.equal(m[key], 0, key);
  const reversed = structuredClone(p);
  for (const w of reversed.layout.wires) {
    [w.a, w.b] = [w.b, w.a];
    w.bends.reverse();
  }
  assert.deepEqual(
    scene(reversed).routes,
    view.routes.map((r) => r.toReversed()),
  );
  return view;
}

function checkExports(p, view) {
  const svg = snapshot(p, view);
  const geometry = drawing(p, view);
  for (const backend of ['svg', 'circuitikz', 'schemdraw']) {
    const result = renderSchematic(p.ir, { backend, layout: p.layout });
    assert.ok(result.svg === svg);
    if (backend === 'circuitikz') assert.ok(result.source === canvasTex(geometry));
    if (backend === 'schemdraw') assert.ok(result.source === canvasPython(geometry));
  }
}

function chain(or, xor) {
  const body = `and(X,A,B); or(Y,${or}); xor(Z,${xor});`;
  const inputs = body.includes('C') ? 'A,B,C' : 'A,B';
  const source = `module m(input ${inputs},output Z); wire X,Y; ${body} endmodule`;
  return prepare({ ir: importVerilog(source, 'gates').ir });
}

test('a rotating gate clears an occupied elbow without moving the saved bend', () => {
  const p = chain('X,C', 'Y,A');
  const before = audit(p);
  const saved = structuredClone(p.layout.wires);
  const elbow = p.layout.wires[2].bends[3];
  assert.deepEqual(elbow, { x: 620, y: 134 });
  p.layout.parts[1].rotation = 180;
  const view = audit(p, new Map([[elbow, { x: 640, y: 134 }]]));
  assert.deepEqual(view.routes[0][0], elbow);
  const editor = scene(p, { selected: new Set(['G2']), wire: 2 });
  assert.deepEqual(editor.routes, view.routes);
  assert.match(editor.html, /data-bend="3" x="635" y="129"/);
  checkExports(p, view);
  assert.deepEqual(p.layout.wires, saved);
  p.layout.parts[1].rotation = 0;
  assert.deepEqual(scene(p).routes, before.routes);
});

test('each simple gate exits outwards with saved bends or a free route in all 16 orientations', () => {
  for (const gate of ['and', 'or', 'xor', 'nand', 'nor', 'not']) {
    const p = pair(gate);
    const [wire] = p.layout.wires;
    if (gate === 'not') wire.bends.push({ x: 316, y: 120 });
    assert.ok(wire.bends.length);
    for (const bends of [wire.bends, []]) {
      wire.bends = bends;
      for (const a of rotations)
        for (const b of rotations) {
          p.layout.parts[0].rotation = a;
          p.layout.parts[1].rotation = b;
          audit(p);
        }
    }
  }
});

test('the two half-adder inputs retain distinct tracks even when their pads face each other', () => {
  const { ir } = importVerilog(
    'module half(input A,B,output S,C); xor(S,A,B); and(C,A,B); endmodule',
    'gates',
  );
  const p = prepare({ ir });
  assert.equal(p.layout.wires.length, 2);
  const swapped = structuredClone(p);
  for (const c of swapped.ir.components)
    c.terminals = Object.fromEntries(Object.entries(c.terminals).reverse());
  for (const a of rotations)
    for (const b of rotations) {
      for (const q of [p, swapped]) {
        q.layout.parts[0].rotation = a;
        q.layout.parts[1].rotation = b;
      }
      assert.deepEqual(audit(p).routes, scene(swapped).routes);
    }
});

function fanout(view) {
  const dots = view.items.filter((x) => x.fill === '#072e34').map((p) => [p.x, p.y]);
  assert.deepEqual(
    dots.sort((a, b) => a[1] - b[1]),
    [
      [180, -84],
      [180, 0],
      [180, 56],
    ],
  );
}

test('rotating one load preserves the common trunk and all three tees', () => {
  const { ir, options } = fanoutGates();
  const p = prepare({ ir, layout: options.layout });
  for (const part of p.layout.parts) {
    for (const angle of rotations) {
      part.rotation = angle;
      fanout(audit(p));
    }
    part.rotation = 0;
  }
  // The centre lines can miss one another by a single unit while the
  // visible two-unit strokes still overlap between the facing loads.
  p.layout.parts[2].rotation = 270;
  p.layout.parts[3].rotation = 90;
  const { routes } = audit(p);
  const turn = (id, pin) => {
    const key = JSON.stringify([id, 'terminals', pin]);
    const i = p.layout.wires.findIndex((w) => w.a === key || w.b === key);
    return routes[i].at(p.layout.wires[i].a === key ? 1 : -2).y;
  };
  assert.ok(turn('G4', 'A') - turn('G3', 'B') >= 4);
  assert.deepEqual(p.layout.wires, options.layout.wires);
});

if (process.env.SCHEMATIC_TEST_ROTATIONS === '1') {
  test('three-stage gates clear shared input tracks in all independent rotations', () => {
    let checked = 0;
    for (const or of ['X,C', 'C,X', 'X,A', 'A,X', 'B,X', 'X,B'])
      for (const xor of ['Y,A', 'A,Y', 'B,Y', 'Y,B', 'X,Y', 'Y,X', 'C,Y', 'Y,C', 'Y,Y']) {
        const p = chain(or, xor);
        const saved = structuredClone(p.layout.wires);
        for (let i = 0; i < 64; i++) {
          const moved = new Map();
          for (const [j, part] of p.layout.parts.entries()) {
            part.rotation = rotations[Math.floor(i / 4 ** j) % 4];
            if (part.rotation !== 180) continue;
            for (const { bends } of p.layout.wires)
              for (const bend of bends)
                if (bend.x === part.x + 60 && Math.abs(bend.y - part.y) === 14)
                  moved.set(bend, { x: bend.x + 20, y: bend.y });
          }
          audit(p, moved);
          checked++;
        }
        assert.deepEqual(p.layout.wires, saved);
      }
    assert.equal(checked, 3456);
  });

  test('all independent rotations of mixed gates, fan-out and the full adder', () => {
    const adder = importVerilog(
      'module adder(input A,B,C,output SUM,COUT); wire p,u,v; xor(p,A,B); and(u,A,B); xor(SUM,p,C); and(v,p,C); or(COUT,u,v); endmodule',
      'gates',
    );
    let checked = 0;
    for (const { ir, options } of [mixedGates(), fanoutGates(), adder]) {
      for (const layout of options ? [undefined, options.layout] : [undefined]) {
        const p = prepare({ ir, layout });
        for (let i = 0; i < 4 ** p.layout.parts.length; i++) {
          for (const [j, part] of p.layout.parts.entries())
            part.rotation = rotations[Math.floor(i / 4 ** j) % 4];
          const view = audit(p);
          if (layout && ir.document_id === 'fanout') fanout(view);
          checked++;
        }
      }
    }
    assert.equal(checked, 11264);
  });
}

test('manual leads and saved elbows survive a rotation in the editor and all three exports', () => {
  const p = pair('and');
  p.layout.parts[0].rotation = 90;
  p.layout.parts[1].rotation = 180;
  const [wire] = p.layout.wires;
  wire.bends.unshift({ x: 636, y: 134 });
  wire.bends.push({ x: 220, y: 196 });
  const original = structuredClone(p);
  const view = audit(p);
  assert.deepEqual(view.routes[0][1], wire.bends[0]);
  assert.deepEqual(view.routes[0].at(-2), wire.bends.at(-1));
  assert.deepEqual(scene(p, { selected: new Set(['G1']) }).routes, view.routes);
  checkExports(p, view);
  assert.deepEqual(p, original);
});

test('a straight vertical connection between two inverters needs no return track', () => {
  const p = pair('not');
  Object.assign(p.layout.parts[0], { x: 100, y: 100, rotation: 90 });
  Object.assign(p.layout.parts[1], { x: 100, y: 360, rotation: 90 });
  assert.deepEqual(audit(p).routes[0], [
    { x: 100, y: 160 },
    { x: 100, y: 300 },
  ]);
  const bend = { x: 100, y: 230 };
  p.layout.wires[0].bends = [bend];
  assert.deepEqual(audit(p).routes[0], [{ x: 100, y: 160 }, bend, { x: 100, y: 300 }]);
  Object.assign(p.layout.parts[1], { x: 300, y: 230, rotation: 0 });
  assert.deepEqual(audit(p).routes[0], [{ x: 100, y: 160 }, bend, { x: 240, y: 230 }]);
});
