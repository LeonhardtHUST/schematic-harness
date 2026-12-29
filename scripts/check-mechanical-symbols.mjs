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
import { renderCanvas, renderSchematic } from '../packages/render/index.js';
import { fanoutGates, mixedGates, symbolCases } from './check-symbols.mjs';

export function mechanicalSheet(angle) {
  // Place each case in its own cell, preserving the editor's local transforms,
  // pin labels and paint order. Only the repeated draft footer is omitted.
  const names = [];
  const cells = symbolCases().map(({ name, p, styles }) => {
    names.push(name);
    p.layout.parts[0].rotation = angle;
    const cell = drawing(p, scene(p, undefined, styles));
    return cell;
  });
  return plate(
    cells,
    names,
    7,
    names.map((name) => name.split(' · ')[1] || 'default'),
  );
}

// Six renderings exercise the four crossing conventions, explicit
// junctions, the simulator reference, and both supply visibility choices.
export function markCases() {
  const load = (path) => JSON.parse(readFileSync(new URL('../' + path, import.meta.url)));
  const result = {};
  const add = (name, ir, user_settings) => {
    const { geometry, svg, report } = renderCanvas(ir, {
      backend: 'schemdraw',
      powerPresentation: { user_settings },
    });
    result[name] = { geometry, svg, report };
  };
  for (const id of ['tee', 'cross', 'crossover', 'bridge']) {
    const ir = load('spec/dsh-schematic-spec/examples/ambiguous-crossing.ir.json');
    const x = ir.observations.crossings[0];
    const connected = id === 'cross' || id === 'tee';
    x.resolution = connected ? 'connected' : 'disconnected';
    x.reason = 'Synthetic regression fixture';
    x.dot = connected ? 'present' : 'absent';
    if (connected) ir.components[1].terminals[1] = 'NET_B';
    if (id === 'tee') {
      ir.observations.wires[1].points[0][1] = 250;
      x.geometry = 'T';
      x.endpoint_touches_other_wire = true;
    }
    if (id === 'bridge')
      ir.render_request = {
        preset: 'legacy-textbook',
        backend: 'auto',
        crossing_compatibility: 'dot_bridge',
      };
    ir.interpretation.crossing_convention = 'dot_plain';
    ir.interpretation.convention_verified = true;
    ir.uncertainties = [];
    add(id, ir, { ground_references: 'show' });
  }
  for (const supply_pins of ['show', 'hide']) {
    add(supply_pins, load('tests/fixtures/opamp-inverting.ir.json'), {
      supply_pins,
      hidden_power_annotation: 'show',
    });
  }
  return result;
}

export function markSheet() {
  const cases = markCases();
  const names = Object.keys(cases);
  return plate(
    Object.values(cases).map((c) => c.geometry),
    names,
    2,
    names,
  );
}

function plate(cells, names, columns, titles) {
  for (const cell of cells) assert.match(cell.items.pop().text, /^Draft/);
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
    const title = titles[i];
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
    cellSizes: cells.map((cell) => cell.items.length + 1),
    width: columns * width,
    height: Math.ceil(cells.length / columns) * height,
    items,
  };
}

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
export function mixedSheet({ ir, options } = mixedGates()) {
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
const reader = fileURLToPath(
  new URL('../docs/evidence/symbols/mechanical/readback.py', import.meta.url),
);
const py = process.env.SCHEMATIC_PYTHON || 'python3';

function illustrations() {
  return [
    ['mixed', mixedSheet()],
    ['fanout', mixedSheet(fanoutGates())],
    ['marks', markSheet()],
  ];
}

// Recheck archived renderings directly. No TeX engine, generated Python
// program or temporary working files are needed for this path.
function replay() {
  const folder = fileURLToPath(new URL('../docs/evidence/symbols/mechanical/', import.meta.url));
  function check(name, sheet, page) {
    const cwd = join(folder, String(name));
    const input = JSON.stringify(sheet);
    const actual = JSON.parse(
      execFileSync(py, ['-I', reader, '--stdin'], {
        cwd,
        input,
        encoding: 'utf8',
        timeout: 90000,
      }),
    );
    for (const key of ['counts', 'cells', 'maxPdfDelta'])
      assert.deepEqual(actual[key], page[key], name);
    assert.deepEqual(page.hashes, {
      'sheet.json': sha(input),
      'diagram.tex': sha(canvasTex(sheet)),
      'diagram.py': sha(canvasPython(sheet)),
      'diagram.pdf': sha(readFileSync(join(cwd, 'diagram.pdf'))),
      'diagram.svg': sha(readFileSync(join(cwd, 'diagram.svg'))),
    });
    console.log(name + ' OK ' + JSON.stringify(actual.counts));
  }
  const report = JSON.parse(readFileSync(join(folder, 'report.json')));
  assert.deepEqual(
    report.pages.map((page) => page.angle),
    [0, 90, 180, 270],
  );
  for (const page of report.pages) check(page.angle, mechanicalSheet(page.angle), page);
  for (const [name, sheet] of illustrations())
    check(name, sheet, JSON.parse(readFileSync(join(folder, name, 'report.json'))));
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
  const log = run('xelatex', [
    '-no-shell-escape',
    '-halt-on-error',
    '-interaction=nonstopmode',
    'diagram.tex',
  ]);
  assert.doesNotMatch(log, /Missing character|Font shape .* undefined/);
  run(py, ['-I', 'diagram.py']);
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
    throw Error('Usage: node scripts/check-mechanical-symbols.mjs NEW_DIRECTORY | --check');
  if (process.argv[2] === '--check') {
    replay();
  } else {
    const folder = resolve(process.argv[2]);
    mkdirSync(folder);
    const report = {
      cases: symbolCases().map((c) => c.name),
      pages: [0, 90, 180, 270].map((angle) => compile(folder, angle)),
    };
    writeFileSync(join(folder, 'report.json'), JSON.stringify(report, null, 2) + '\n');
    for (const [name, sheet] of illustrations()) {
      const { angle: _, ...result } = compile(folder, name, sheet);
      writeFileSync(join(folder, name, 'report.json'), JSON.stringify(result, null, 2) + '\n');
    }
    console.log(JSON.stringify(report));
  }
}
