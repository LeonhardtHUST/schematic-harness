import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { renderSchematic } from '../../packages/render/index.js';

const fixture = () =>
  JSON.parse(readFileSync(new URL('../fixtures/opamp-inverting.ir.json', import.meta.url), 'utf8'));

// Work in the symbol's local coordinates so a routing change can move U1.
function outline(svg, classic = false) {
  const body = /<g\b[^>]*data-component="U1"[^>]*>([\s\S]*?)<\/g>/u.exec(svg)?.[1];
  assert.ok(body);
  const paths = [...body.matchAll(/<path d="M([^"]+)"/gu)].map(([, d], i) => {
    assert.equal(d.endsWith('Z'), i === 0 || (!classic && i === 1));
    return d
      .replace(/Z$/, '')
      .split('L')
      .map((pair) => pair.split(' ').map(Number));
  });
  const [frame, ...leads] = paths;
  const top = frame[0],
    bottom = frame.at(-1),
    tip = [frame[1][0], 0];
  if (classic) {
    assert.equal(frame.length, 3);
    assert.deepEqual(frame[1], tip);
    assert.doesNotMatch(body, /∞/u);
  } else {
    assert.deepEqual(frame, [
      [-38, -36],
      [38, -36],
      [38, 36],
      [-38, 36],
    ]);
    const triangle = leads.shift();
    assert.equal(triangle.length, 3);
    for (const [i, [x, y]] of triangle.entries()) {
      const [u, v] = triangle[(i + 1) % 3];
      assert.ok(Math.abs(Math.hypot(x - u, y - v) - 16) < 0.001);
      assert.ok(x > top[0] && x < tip[0] && y > top[1] && y < bottom[1]);
    }
    assert.match(body, />∞<\/text>/u);
  }
  assert.equal(top[0], bottom[0]);
  assert.ok(tip[0] > top[0] && bottom[1] > top[1]);
  assert.equal(tip[1], (top[1] + bottom[1]) / 2);
  const inputs = leads.filter(([, end]) => end[0] < top[0]);
  assert.equal(inputs.length, 2);
  assert.ok(
    inputs.every(([[x, y], [, pinY]]) => x === top[0] && y === pinY && y > top[1] && y < bottom[1]),
  );
  assert.deepEqual(
    leads.filter(([, end]) => end[0] > tip[0]).map(([start]) => start),
    [tip],
  );
  return { top, tip, bottom, supplies: leads.filter(([a, b]) => a[0] === b[0]) };
}

test('bare IR draws both supply stubs exactly to the op-amp outline', () => {
  const ir = fixture();
  for (const preset of ['default', 'ieee-classic'])
    for (const backend of ['svg', 'circuitikz', 'schemdraw']) {
      const { svg } = renderSchematic(ir, { backend, preset });
      const classic = preset === 'ieee-classic';
      const { top, tip, bottom, supplies } = outline(svg, classic);
      assert.equal(supplies.length, 2);
      for (const base of [top, bottom]) {
        const [[x, y], pin] = supplies.find(
          ([, point]) =>
            (point[1] < top[1] && base === top) || (point[1] > bottom[1] && base === bottom),
        );
        assert.ok(x > base[0] && x < tip[0]);
        const edge = classic
          ? base[1] + ((tip[1] - base[1]) * (x - base[0])) / (tip[0] - base[0])
          : base[1];
        assert.ok(Math.abs(y - edge) < 0.02);
        assert.ok(Math.abs(pin[1] - tip[1]) > Math.abs(y - tip[1]));
      }
    }
});
test('explicit supply hiding leaves signal leads and IR intact', () => {
  const ir = fixture();
  const before = structuredClone(ir);
  const { svg } = renderSchematic(ir, {
    backend: 'svg',
    powerPresentation: {
      diagram_context: 'analog_analysis',
      user_settings: { supply_pins: 'hide' },
    },
  });
  assert.equal(outline(svg).supplies.length, 0);
  assert.match(svg, /Supply pins hidden/);
  assert.deepEqual(ir, before);
  assert.throws(
    () =>
      renderSchematic(ir, {
        backend: 'svg',
        powerPresentation: {
          diagram_context: 'engineering_schematic',
          user_settings: { supply_pins: 'hide' },
        },
      }),
    { code: 'RENDER_UNSUPPORTED' },
  );
});
