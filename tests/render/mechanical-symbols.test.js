import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { canvasTex } from '../../packages/render/canvas-tex.js';
import { canvasPython } from '../../packages/render/canvas-python.js';
import { prepare } from '../../packages/editor/model.js';
import { scene } from '../../packages/editor/draw.js';
import { renderSchematic } from '../../packages/render/index.js';
import { mixedGates } from '../../scripts/check-symbols.mjs';
import { inspectCells } from '../../scripts/check-standard-symbols.mjs';
import { mechanicalSheet, mixedSheet } from '../../scripts/check-mechanical-symbols.mjs';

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

test('mixed gate styles put the junction at the visible T and keep the A/N3 crossover clear', () => {
  const { ir, options } = mixedGates();
  const original = structuredClone(ir);
  const sheet = mixedSheet();
  const { hashes, maxPdfDelta, counts } = JSON.parse(archive('mixed/report.json'));
  assert.ok(maxPdfDelta < 0.1);
  assert.deepEqual(counts, { closed: 6, path: 25, circle: 21, text: 19 });
  assert.equal(sha(JSON.stringify(sheet)), hashes['sheet.json']);
  assert.equal(sha(canvasTex(sheet)), hashes['diagram.tex']);
  assert.equal(sha(canvasPython(sheet)), hashes['diagram.py']);
  for (const name of ['diagram.pdf', 'diagram.svg'])
    assert.equal(sha(archive('mixed/' + name)), hashes[name]);
  for (const backend of ['svg', 'circuitikz', 'schemdraw']) {
    const { report, svg } = renderSchematic(ir, { ...options, backend });
    assert.deepEqual(
      report.components.map((c) => c.symbol_reference.refs[0]),
      ['IEEE91:5.1-17', 'S01580', 'S01574', 'IEEE91:5.1-13', 'S01567', 'IEEE91:5.1-1'],
    );
    assert.match(svg, /cx="420" cy="90" r="3" fill="#072e34"/);
    assert.equal(svg.match(/fill="#072e34"/g).length, 1);
    assert.doesNotMatch(svg, /cx="470" cy="-14"/);
  }
  assert.deepEqual(ir, original);
  const p = prepare({ ir, layout: options.layout });
  const dots = () =>
    scene(p)
      .items.filter((i) => i.fill === '#072e34')
      .map(({ x, y }) => [x, y]);
  for (const w of p.layout.wires) [w.b, w.a] = [w.a, w.b];
  assert.deepEqual(dots(), [[420, 90]]);
  // Route a different net through the same bend. Do not imply a connection.
  const other = p.layout.wires.find((w) => w.a.includes('G2') && w.b.includes('G1'));
  other.bends = [
    { x: 430, y: 90 },
    { x: 410, y: 90 },
  ];
  assert.deepEqual(dots(), [[340, 90]]);
});

test('every cell of every compiled page rejects an omitted or out-of-tolerance readback', () => {
  const report = JSON.parse(archive('report.json'));
  const checked = new Set();
  for (const page of report.pages) {
    const sheet = mechanicalSheet(page.angle);
    inspectCells(sheet, page);
    for (const cell of page.cells) {
      for (const [field, value] of [
        ['maxSvgDelta', 0.001],
        ['maxPdfDelta', 0.1],
      ]) {
        const previous = cell[field];
        cell[field] = value;
        assert.throws(() => inspectCells(sheet, page), {
          code: 'ERR_ASSERTION',
          message: cell.name,
        });
        cell[field] = previous;
      }
      checked.add(cell.name + '/' + page.angle);
    }
    page.cells.pop();
    assert.throws(() => inspectCells(sheet, page), { code: 'ERR_ASSERTION' });
  }
  assert.equal(checked.size, 53 * 4);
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
