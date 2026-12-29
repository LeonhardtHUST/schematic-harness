import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import YAML from 'yaml';
import { pins } from '../packages/editor/model.js';
import { bounds, scene, snapshot } from '../packages/editor/draw.js';
import { embedFonts } from '../packages/editor/fonts/index.js';
import { symbolCases } from './check-symbols.mjs';
import { markCases, markSheet, mechanicalSheet } from './check-mechanical-symbols.mjs';
import { auditLibrary } from './check-standard-symbols.mjs';

const project = (name) => readFileSync(new URL('../docs/' + name, import.meta.url));
const sheetFile = (name) => project('evidence/symbols/mechanical/' + name);
const svgUrl = (svg) => 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');

// Only the repository's own drawings can enter the offline review. Verify
// the archived renderings as well as the current cell and source bindings.
function plate(sheet, page, key, columns) {
  function archived(ext) {
    const bytes = sheetFile(key + '/diagram.' + ext);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), page.hashes['diagram.' + ext]);
    return bytes;
  }
  const { width, height } = sheet;
  const w = width / columns,
    h = height / Math.ceil(page.cells.length / columns);
  const cells = page.cells.map((cell, i) => ({
    ...cell,
    box: [(i % columns) * w, Math.floor(i / columns) * h, w, h],
  }));
  return {
    width,
    height,
    cells,
    svg: svgUrl(embedFonts(archived('svg').toString())),
    pdf: 'data:application/pdf;base64,' + archived('pdf').toString('base64'),
  };
}

// Mirror the plate's centering so both drawings use the same scale.
function crop(page, cell, width, height) {
  const [x, y, w, h] = page.cells[cell - 1].box;
  assert.ok(width <= w && height <= h);
  return [Math.round(x + (w - width) / 2), Math.round(y + (h - height) / 2), width, height];
}

export function reviewPage() {
  const report = auditLibrary();
  assert.deepEqual(report, JSON.parse(project('standards-audit/report.json')));
  const rules = YAML.parse(project('standards-audit/current.yaml').toString());
  const archive = JSON.parse(sheetFile('report.json'));
  const plates = Object.fromEntries(
    archive.pages.map((p) => [p.angle, plate(mechanicalSheet(p.angle), p, p.angle, 7)]),
  );
  plates.marks = plate(markSheet(), JSON.parse(sheetFile('marks/report.json')), 'marks', 2);
  const rows = symbolCases().map(({ p, styles, name }, i) => {
    const { cell, refs, status } = report.cases[i];
    const component = p.ir.components[0];
    const visible = scene(p, undefined, styles)
      .items.filter((item) => item.pin)
      .map((item) => item.pin);
    const hidden = pins(component)
      .map((pin) => pin.name)
      .filter((pin) => !visible.includes(pin));
    const poses = report.rotations.map((key) => {
      p.layout.parts[0].rotation = key;
      const view = scene(p, undefined, styles);
      const [, , width, height] = bounds(p, view);
      return {
        key,
        cell,
        label: key + '°',
        box: crop(plates[key], cell, width, height),
        svg: svgUrl(snapshot(p, view)),
      };
    });
    return { name, status, refs, visible, hidden, poses, note: rules.other[name]?.at(-1) };
  });
  const marks = markCases();
  const names = {
    junction: '实心接点',
    tee: 'T 形接点',
    cross: '四臂相连',
    crossover: '跨线与弧桥',
    spice_ground: '仿真参考节点',
    supply: '供电显示',
  };
  const labels = {
    tee: '三臂相连',
    cross: '四臂相连',
    crossover: '无点跨线',
    bridge: '弧桥',
    show: '显示供电',
    hide: '隐藏供电',
  };
  for (const { name, status, refs, cells } of report.marks.entries) {
    const poses = cells.map((cell) => {
      const sample = report.marks.samples[cell - 1];
      const { width, height } = marks[sample.name].geometry;
      return {
        key: 'marks',
        cell,
        label: labels[sample.name],
        box: crop(plates.marks, cell, width, height),
        svg: svgUrl(marks[sample.name].svg),
      };
    });
    rows.push({ name: names[name], status, refs, poses, note: rules.marks[name].at(-1) });
  }
  // The inputs are data, including any labels that look like markup.
  const data = JSON.stringify({ rows, plates, pages: report.pages }).replaceAll('<', '\\u003c');
  const template = readFileSync(new URL('symbol-review.html', import.meta.url), 'utf8');
  return template.replace('<!--REVIEW_DATA-->', () => data);
}

if (import.meta.main) {
  if (process.argv.length !== 3)
    throw Error('Usage: node scripts/review-symbols.mjs NEW_FILE.html');
  writeFileSync(process.argv[2], reviewPage(), { flag: 'wx' });
}
