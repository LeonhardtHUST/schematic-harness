import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { drawing, scene } from '../packages/editor/draw.js';
import { canvasTex } from '../packages/render/canvas-tex.js';
import { canvasPython } from '../packages/render/canvas-python.js';
import { prepare } from '../packages/editor/model.js';
import { renderSchematic } from '../packages/render/index.js';
import { mixedGates, symbolCases } from './check-symbols.mjs';

export function mechanicalSheet(angle) {
  // Place each case in its own cell, preserving the editor's local transforms,
  // pin labels and paint order. Only the repeated draft footer is omitted.
  const names = [];
  const cells = symbolCases().map(({ name, p, styles }) => {
    names.push(name);
    p.layout.parts[0].rotation = angle;
    const cell = drawing(p, scene(p, undefined, styles));
    assert.match(cell.items.pop().text, /^Draft/);
    return cell;
  });
  const columns = 7;
  const width = Math.max(...cells.map((c) => Math.ceil(c.width)));
  const height = Math.max(...cells.map((c) => Math.ceil(c.height)));
  const items = [];
  for (const [i, cell] of cells.entries()) {
    const x = (i % columns) * width;
    const y = Math.floor(i / columns) * height;
    const dx = Math.round(x + (width - cell.width) / 2);
    const dy = Math.round(y + (height - cell.height) / 2);
    for (const item of cell.items) {
      if (item.points) item.points = item.points.map(([a, b]) => [a + dx, b + dy]);
      else {
        item.x += dx;
        item.y += dy;
      }
      items.push(item);
    }
    const title = names[i].split(' · ')[1] || 'default';
    items.push({
      kind: 'text',
      x: x + width / 2,
      y: y + height - 20,
      size: 14,
      fill: '#935418',
      text: i + 1 + ' ' + title,
    });
  }
  return {
    names,
    width: columns * width,
    height: Math.ceil(cells.length / columns) * height,
    items,
  };
}

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
export function mixedSheet() {
  const { ir, options } = mixedGates();
  const p = prepare({ ir, layout: options.layout });
  const styles = new Map(
    Object.entries(options.symbol_instance_overrides).map(([id, origin]) => [
      id,
      { origin, logic_shape: origin.style },
    ]),
  );
  const sheet = drawing(p, scene(p, undefined, styles));
  assert.equal(
    renderSchematic(ir, { ...options, backend: 'schemdraw' }).source,
    canvasPython(sheet),
  );
  assert.equal(renderSchematic(ir, { ...options, backend: 'circuitikz' }).source, canvasTex(sheet));
  return sheet;
}
function compile(folder, angle, sheet = mechanicalSheet(angle)) {
  const cwd = join(folder, String(angle));
  mkdirSync(cwd);
  const tex = canvasTex(sheet);
  const python = canvasPython(sheet);
  writeFileSync(join(cwd, 'sheet.json'), JSON.stringify(sheet));
  writeFileSync(join(cwd, 'diagram.tex'), tex);
  writeFileSync(join(cwd, 'diagram.py'), python);
  const run = (file, args) => execFileSync(file, args, { cwd, encoding: 'utf8', timeout: 90000 });
  const py = process.env.SCHEMATIC_PYTHON || 'python3';
  const log = run('xelatex', [
    '-no-shell-escape',
    '-halt-on-error',
    '-interaction=nonstopmode',
    'diagram.tex',
  ]);
  assert.doesNotMatch(log, /Missing character|Font shape .* undefined/);
  run(py, ['-I', 'diagram.py']);
  const reader = fileURLToPath(
    new URL('../docs/evidence/symbols/mechanical/readback.py', import.meta.url),
  );
  const checked = JSON.parse(run(py, ['-I', reader]));
  const hashes = Object.fromEntries(
    ['sheet.json', 'diagram.tex', 'diagram.py', 'diagram.pdf', 'diagram.svg'].map((name) => [
      name,
      sha(readFileSync(join(cwd, name))),
    ]),
  );
  return { angle, tex: log.split('\n')[0].split(' (preloaded format=')[0], ...checked, hashes };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  if (process.argv.length !== 3)
    throw Error('Usage: node scripts/check-mechanical-symbols.mjs NEW_DIRECTORY');
  const folder = resolve(process.argv[2]);
  mkdirSync(folder);
  const report = {
    cases: symbolCases().map((c) => c.name),
    pages: [0, 90, 180, 270].map((angle) => compile(folder, angle)),
  };
  writeFileSync(join(folder, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  const { angle: _, ...mixed } = compile(folder, 'mixed', mixedSheet());
  writeFileSync(join(folder, 'mixed', 'report.json'), JSON.stringify(mixed, null, 2) + '\n');
  console.log(JSON.stringify(report));
}
