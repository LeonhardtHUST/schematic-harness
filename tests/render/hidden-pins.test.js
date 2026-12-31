import assert from 'node:assert/strict';
import test from 'node:test';
import { scene } from '../../packages/editor/draw.js';
import { index, prepare } from '../../packages/editor/model.js';
import { canvasPython } from '../../packages/render/canvas-python.js';
import { canvasTex } from '../../packages/render/canvas-tex.js';
import { renderCanvas, renderSchematic } from '../../packages/render/index.js';
import { metrics } from '../../scripts/measure-routing.mjs';
import { railCases } from '../../scripts/check-symbols.mjs';

// The fixtures have no junctions. Match each exported trace to the actual
// pad centres, including the two resistor ends that survive the hidden pin.
function checkRail({ svg, geometry }, net, count) {
  const pads = geometry.items.filter((item) => item.net === net);
  assert.equal(pads.length, count);
  assert.equal(svg.split('data-net="' + net + '"').length - 1, count);
  assert.equal(geometry.items.filter((item) => item.fill === '#072e34').length, count - 2);
  const coords = pads.map(({ x, y }) => [x, y].join());
  const ends = [];
  const [, left, top] = svg.match(/viewBox="(\S+) (\S+) /);
  for (const { kind, stroke, points } of geometry.items) {
    if (kind !== 'path' || stroke !== '#08796b') continue;
    const edge = [points[0].join(), points.at(-1).join()];
    if (!edge.some((p) => coords.includes(p))) continue;
    assert.notEqual(edge[0], edge[1]);
    ends.push(...edge);
    const d = points.map(([x, y]) => [x + Number(left), y + Number(top)].join(' ')).join('L');
    assert.ok(svg.includes('d="M' + d + '"'));
  }
  assert.equal(ends.length, 2 * (count - 1));
  assert.deepEqual(new Set(ends), new Set(coords));
}

function checkRoutes(ir, layout, styles, visible) {
  const p = prepare({ ir, layout }, styles);
  assert.deepEqual(p.layout.parts, layout.parts);
  const { blocked, routes, items, coords } = scene(p, undefined, styles);
  assert.equal(items.filter((item) => item.fill === '#072e34').length, Number(visible));
  const pins = index(p, styles);
  const pads = items.filter((item) => item.pin);
  assert.equal(pads.length, pins.size);
  assert.equal(p.layout.wires.length, pads.length - new Set(pads.map((p) => p.net)).size);
  const traces = p.layout.wires.map(({ a, b, bends }, i) => {
    const net = pins.get(a).net;
    assert.equal(net, pins.get(b).net);
    const route = routes[i];
    for (const [key, end] of [
      [a, route[0]],
      [b, route.at(-1)],
    ]) {
      const pad = pads[coords.indexOf(key)];
      assert.deepEqual([end.x, end.y, net], [pad.x, pad.y, pad.net]);
    }
    let at = -1;
    for (const bend of bends) {
      at = route.findIndex((pt, j) => j > at && pt.x === bend.x && pt.y === bend.y);
      assert.ok(at >= 0, 'lost or reordered bend');
    }
    // Two wires share a lead to the tee. No single wire may double back.
    const single = metrics([{ net, route }]);
    assert.equal(single.length, single.uniqueLength);
    return { net, route };
  });
  const bodies = p.layout.parts.map(({ id, x, y }) => {
    const body = blocked.find((b) => b.left + b.right === 2 * x && b.top + b.bottom === 2 * y);
    assert.ok(body);
    return { id, ...body };
  });
  const stats = metrics(traces, bodies);
  for (const key of ['overlaps', 'contacts', 'penetrations', 'crossings'])
    assert.deepEqual(stats.details[key], []);
  for (const label of blocked.filter((b) => b.text)) {
    assert.ok(
      !blocked.some(
        (b) =>
          b !== label &&
          b.right > label.left &&
          b.left < label.right &&
          b.bottom > label.top &&
          b.top < label.bottom,
      ),
      label.text + ' overlaps a pad, wire or label',
    );
  }
}

for (const { ir, net, setting, angle } of railCases()) {
  test(net + ' remains connected when the original wire hub is hidden', () => {
    const saved = prepare({ ir }).layout;
    saved.parts[0].rotation = angle;
    const rotated = structuredClone(saved);
    for (const [i, part] of rotated.parts.entries()) part.rotation = (i + 1) * 90;
    const original = structuredClone({ ir, saved, rotated });
    for (const layout of [undefined, saved, rotated])
      for (const show of ['show', 'hide']) {
        const user_settings = { supply_pins: 'show', external_pullups: 'show', [setting]: show };
        const options = { ...(layout && { layout }), powerPresentation: { user_settings } };
        const result = renderCanvas(ir, { ...options, backend: 'schemdraw' });
        assert.equal(result.report.components[0][setting + '_rendered'], show === 'show');
        checkRail(result, net, show === 'show' ? 3 : 2);
        if (!layout) {
          const styles = new Map(result.report.components.map((r) => [r.id, r]));
          for (let pattern = 0; pattern < 4 ** 3; pattern++) {
            const copy = JSON.parse(JSON.stringify(saved));
            for (const [i, part] of copy.parts.entries())
              part.rotation = 90 * (Math.floor(pattern / 4 ** i) % 4);
            checkRoutes(ir, copy, styles, show === 'show');
          }
        }
        for (const backend of ['svg', 'circuitikz', 'schemdraw']) {
          const output = renderSchematic(ir, { ...options, backend });
          assert.ok(output.svg === result.svg);
          if (backend === 'circuitikz') assert.ok(output.source === canvasTex(result.geometry));
          if (backend === 'schemdraw') assert.ok(output.source === canvasPython(result.geometry));
        }
      }
    assert.deepEqual({ ir, saved, rotated }, original);
  });
}
