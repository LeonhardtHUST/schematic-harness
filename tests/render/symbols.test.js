import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { scene } from '../../packages/editor/draw.js';
import {
  inspectLibrary,
  inspectPose,
  inspectSymbol,
  symbolCases,
} from '../../scripts/check-symbols.mjs';

test('every symbol, style and rotation matches the audited geometry and visible pin map', () => {
  const report = JSON.parse(
    readFileSync(new URL('../../docs/evidence/symbols/report.json', import.meta.url)),
  );
  assert.deepEqual(inspectLibrary(), report);
});

test('catch the old butt caps on G1/G2, a closed XOR arc and a detached input', () => {
  for (const name of ['XOR', 'AND']) {
    const entry = symbolCases().find((row) => row.name === name);
    const { p, styles } = entry;
    const view = scene(p, undefined, styles);
    const ui = scene(p, { selected: new Set() }, styles);
    const check = () => inspectSymbol(entry, view, ui);
    check();
    const saved = view.html;
    view.html = saved.replace('Z"', 'L-38 -28"');
    assert.throws(check, /closure/);
    view.html = saved;
    if (name === 'XOR') {
      const before = ui.html;
      ui.html = before.replace('L-46 28"', 'L-46 28Z"');
      assert.throws(check, /closure/);
      ui.html = before;
      const input = view.items[view.items.findIndex((item) => item.pin === 'B') - 1];
      input.points[0][0] = -36.25;
      assert.throws(check, /detached pin B/);
      input.points[0][0] = -28.25;
    }
    view.items[view.items.findIndex((item) => item.pin === 'A') - 1].points[0][0] -= 1;
    assert.throws(check, /detached pin/);
  }
});

test('each rotated pose rejects a shifted terminal or a rotated polarity mark', () => {
  const entries = symbolCases();
  let terminals = 0;
  let polarities = 0;
  for (const entry of entries) {
    const { p, styles } = entry;
    const reference = scene(p, undefined, styles).items;
    for (const angle of [0, 90, 180, 270]) {
      p.layout.parts[0].rotation = angle;
      const { items } = scene(p, undefined, styles);
      const check = () => inspectPose(entry, reference, items, angle);
      check();
      const pin = items.find((item) => item.pin);
      pin.x++;
      assert.throws(check, /° item/);
      pin.x--;
      terminals++;
      if (p.ir.components[0].type === 'analog.opamp') {
        const minus = items.find((item) => item.text === '−');
        assert.equal(minus.angle, 0);
        minus.angle = 90;
        assert.throws(check, /° item/);
        polarities++;
      }
      if (p.ir.components[0].type === 'energy.dc_voltage_source') {
        const { points } = items[items.indexOf(pin) - 2];
        assert.equal(points[0][1], points[1][1]);
        points[1][1]++;
        assert.throws(check, /° item/);
        polarities++;
      }
    }
  }
  assert.equal(terminals, 212);
  assert.equal(polarities, 24);
});

test('both switch states retain two contacts, only the closed switch bridges them', () => {
  for (const { p, styles } of symbolCases().filter(
    (c) => c.p.ir.components[0].type === 'switch_control.spst',
  )) {
    const { items } = scene(p, undefined, styles);
    assert.deepEqual(
      items.filter((i) => i.kind === 'circle' && !i.pin).map((i) => i.x),
      [-18, 18],
    );
    assert.equal(items[0].points.at(-1)[0] === 28, p.ir.components[0].state === 'closed');
  }
});
