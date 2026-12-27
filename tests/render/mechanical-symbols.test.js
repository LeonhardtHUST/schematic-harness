import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { canvasTex } from '../../packages/render/canvas-tex.js';
import { canvasPython } from '../../packages/render/canvas-python.js';
import { mechanicalSheet } from '../../scripts/check-mechanical-symbols.mjs';

const archive = (name) =>
  readFileSync(new URL('../../docs/evidence/symbols/mechanical/' + name, import.meta.url));
const sha = (value) => createHash('sha256').update(value).digest('hex');

test('only explicit outlines use cycle and polygon, without a repeated endpoint', () => {
  const stroke = {
    kind: 'path',
    width: 2,
    stroke: '#123456',
    fill: 'none',
    points: [
      [0, 0],
      [12, 0],
      [0, 12],
      [0, 0],
    ],
  };
  const drawing = { width: 20, height: 20, items: [stroke, { ...stroke, closed: true }] };
  const py = canvasPython(drawing);
  const tex = canvasTex(drawing);
  assert.ok(py.includes('fig.poly([[0,0],[12,0],[0,-12],[0,0]], closed=False'));
  assert.ok(py.includes('fig.poly([[0,0],[12,0],[0,-12]], closed=True'));
  assert.ok(tex.includes('(0bp,0bp) -- (9bp,0bp) -- (0bp,-9bp) -- (0bp,0bp);'));
  assert.ok(tex.includes('(0bp,0bp) -- (9bp,0bp) -- (0bp,-9bp) -- cycle;'));
  assert.equal(stroke.points.length, 4);
});

test('all mechanical symbol sources and archived artifacts match their compiled readback', () => {
  const report = JSON.parse(archive('report.json'));
  assert.deepEqual(
    report.pages.map((p) => p.angle),
    [0, 90, 180, 270],
  );
  assert.ok(report.cases.includes('SN74HC74N'));
  for (const { angle, hashes, maxPdfDelta, counts } of report.pages) {
    const sheet = mechanicalSheet(angle);
    assert.deepEqual(report.cases, sheet.names);
    const tex = canvasTex(sheet);
    const py = canvasPython(sheet);
    assert.equal(maxPdfDelta < 0.1, true);
    assert.equal(sha(JSON.stringify(sheet)), hashes['sheet.json']);
    assert.equal(sha(tex), hashes['diagram.tex']);
    assert.equal(sha(py), hashes['diagram.py']);
    assert.equal(tex.match(/ -- cycle;/g).length, counts.closed);
    assert.equal(py.match(/closed=True/g).length, counts.closed);
    assert.equal(py.match(/closed=False/g).length, counts.path);
    for (const name of ['diagram.pdf', 'diagram.svg']) {
      assert.equal(sha(archive(angle + '/' + name)), hashes[name]);
    }
  }
});
