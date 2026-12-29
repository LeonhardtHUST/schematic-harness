import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { bounds, scene } from '../../packages/editor/draw.js';
import { embedFonts } from '../../packages/editor/fonts/index.js';
import { symbolCases } from '../../scripts/check-symbols.mjs';

const executablePath = process.env.SCHEMATIC_EDITOR_BROWSER;

// Read back the browser's transform and hit test. The editor keeps nested
// SVG groups, whereas PDF and Schemdraw use flattened world coordinates.
async function inspect({ html, frame, items, coords, name }) {
  const root = document.querySelector('svg');
  root.setAttribute('viewBox', frame.join(' '));
  root.querySelector('#instance').innerHTML = html;
  await document.fonts.ready;
  const shapes = root.querySelectorAll('#instance :is(path,circle,text)');
  const check = (pass, label) => {
    if (!pass) throw Error(name + ' ' + label);
  };
  const near = (a, b) => Math.abs(a - b) < 0.003;
  check(shapes.length === items.length, 'shape count');
  const local = root.getScreenCTM().inverse();
  let pins = 0;
  for (const [i, node] of shapes.entries()) {
    const item = items[i];
    const screen = node.getScreenCTM();
    const world = local.multiply(screen);
    const point = (p, x, y) => {
      const q = new DOMPoint(p.x, p.y).matrixTransform(world);
      check(near(q.x, x) && near(q.y, y), i + ' coordinates');
    };
    check(node.localName === item.kind, i + ' type');
    if (item.kind === 'path') {
      const length = node.getTotalLength();
      const expected = item.points.slice(1).reduce((s, [x, y], j) => {
        const [x0, y0] = item.points[j];
        return s + Math.hypot(x - x0, y - y0);
      }, 0);
      check(near(length, expected) && length > 0, i + ' length');
      point(node.getPointAtLength(0), ...item.points[0]);
      point(node.getPointAtLength(length), ...item.points.at(-1));
    } else if (item.kind === 'circle') {
      const pos = { x: node.cx.baseVal.value, y: node.cy.baseVal.value };
      point(pos, item.x, item.y);
      check(node.r.baseVal.value === item.r, i + ' radius');
      if (item.pin) {
        pins++;
        const { x, y } = new DOMPoint(pos.x, pos.y).matrixTransform(screen);
        check(document.elementFromPoint(x, y) === node, 'obscured pin ' + item.pin);
        if (coords) check(JSON.parse(coords[node.dataset.pin])[2] === item.pin, 'hit ' + item.pin);
        else
          check(node.dataset.pin === item.pin && node.dataset.net === item.net, 'net ' + item.pin);
      }
    } else {
      point(
        { x: node.x.baseVal.getItem(0).value, y: node.y.baseVal.getItem(0).value },
        item.x,
        item.y,
      );
      const a = (item.angle * Math.PI) / 180;
      check(near(world.a, Math.cos(a)) && near(world.b, Math.sin(a)), i + ' text rotation');
      check(node.textContent === item.text && node.getComputedTextLength() > 0, i + ' text');
    }
  }
  return pins;
}

test(
  'Chromium reads back all four orientations and hits each visible pad in both SVG modes',
  { skip: !executablePath, timeout: 120000 },
  async (t) => {
    const browser = await chromium.launch({ executablePath });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1100, height: 860 } });
    await page.setContent(
      embedFonts(
        '<svg width="1000" height="800" font-family="JetBrains Maple Mono,monospace" stroke-width="2"><g id="instance"></g></svg>',
      ),
    );
    let poses = 0,
      pins = 0;
    for (const { p, styles, name } of symbolCases())
      for (const rotation of [0, 90, 180, 270]) {
        const part = p.layout.parts[0];
        Object.assign(part, { rotation, x: 93, y: -57 });
        const view = scene(p, undefined, styles);
        const selected = scene(p, { selected: new Set([part.id]) }, styles);
        const base = { name: name + ' ' + rotation, frame: bounds(p, view), items: view.items };
        const count = await page.evaluate(inspect, { ...base, html: view.html });
        const hits = await page.evaluate(inspect, {
          ...base,
          html: selected.html,
          coords: selected.coords,
        });
        assert.equal(hits, count, name);
        pins += hits;
        poses++;
      }
    assert.deepEqual({ poses, pins }, { poses: 212, pins: 1344 });
  },
);
