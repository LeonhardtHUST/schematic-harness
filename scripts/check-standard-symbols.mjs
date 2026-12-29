import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';
import { symbolReference } from '../packages/render/symbol-reference.js';
import { drawing, scene, snapshot } from '../packages/editor/draw.js';
import { canvasPython } from '../packages/render/canvas-python.js';
import { canvasTex } from '../packages/render/canvas-tex.js';
import { markCases, markSheet, mechanicalSheet } from './check-mechanical-symbols.mjs';
import { symbolCases, inspectLibrary } from './check-symbols.mjs';

const read = (name) =>
  readFileSync(new URL('../docs/standards-audit/' + name, import.meta.url), 'utf8');
const rules = YAML.parse(read('current.yaml'));
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const references = read('sources.sha256');
const { gates, packages, other } = rules;

// Match the number on the original PDF page, never a copied image.
function checkSources(dir) {
  const sources = new Map();
  for (const row of references.trimEnd().split('\n')) {
    const name = row.slice(66);
    const file = join(dir, name);
    assert.equal(hash(readFileSync(file)), row.slice(0, 64), name);
    const id = /第(\d+)部分/.exec(name)?.[1] ?? name.split(' ')[0];
    // Read only the editions used to locate numbered references.
    if (id !== 'IEC' && !/^\d+$/.test(id)) continue;
    let pages;
    try {
      pages = execFileSync('pdftotext', ['-layout', file, '-'], {
        encoding: 'utf8',
        maxBuffer: 8 * 1024 * 1024,
      }).split('\f');
    } catch (error) {
      throw Error('Cannot check page numbers for ' + name + ': ' + error.message);
    }
    sources.set(
      id,
      pages.map((s) => s.replaceAll(/\s+/g, '')),
    );
  }
  for (const [id, [part, gb, iec]] of Object.entries(rules.references)) {
    for (const [doc, page] of [
      [String(part), gb],
      ['IEC', iec],
    ]) {
      const pages = sources.get(doc);
      assert.ok(pages[page - 1].includes(id), id + ' ' + doc + ' p.' + page);
    }
  }
}

const rectangle = (x, y) => [
  [-x, -y],
  [x, -y],
  [x, y],
  [-x, y],
  [-x, -y],
];
const circles = (body) => body.filter((i) => i.kind === 'circle').map(({ x, y, r }) => [x, y, r]);

// Local drawing dimensions, not tolerances specified by a standard.
function checkGateCurves(key, outline, auxiliary) {
  assert.deepEqual(outline[0], [-38, -28]);
  assert.deepEqual(outline.at(-1), outline[0]);
  if (key === 'AND' || key === 'NAND') {
    assert.equal(outline.length, 28);
    assert.deepEqual(outline.at(-2), [-38, 28]);
    const arc = outline.slice(1, -2);
    assert.deepEqual(
      [arc[0], arc[12], arc[24]],
      [
        [8, -28],
        [38, 0],
        [8, 28],
      ],
    );
    for (const [i, [x, y]] of arc.entries()) {
      assert.ok(x >= 8 && Math.abs(Math.hypot((x - 8) / 30, y / 28) - 1) < 0.00003);
      if (i > 0) {
        const [u, v] = arc[i - 1];
        assert.ok(y > v && Math.hypot((x - u) / 30, (y - v) / 28) < 0.131);
      }
    }
    return;
  }
  // The two halves meet at the tip. Check symmetry and the quadratic profile.
  assert.equal(outline.length, 61);
  if (key === 'XOR') assert.equal(auxiliary?.length, 21);
  assert.deepEqual(outline[20], [38, 0]);
  for (let i = 0; i <= 20; i++) {
    const [x, y] = outline[i];
    const t = i / 20;
    assert.ok(Math.abs(x - (-38 + 106 * t - 30 * t * t)) < 0.001);
    assert.ok(Math.abs(y - (-28 - 8 * t + 36 * t * t)) < 0.001);
    assert.deepEqual(outline[40 - i], [x, Math.abs(y)]);
    const [u, v] = outline[40 + i];
    assert.ok(Math.abs(v - (28 - 56 * t)) < 0.001);
    assert.ok(Math.abs(u + 25 + 13 * (v / 28) ** 2) < 0.001);
    if (key === 'XOR') {
      const [ax, ay] = auxiliary[20 - i];
      assert.ok(ay === v && Math.abs(u - ax - 8) < 0.001);
    }
  }
}

export function inspectFeatures(name, items) {
  const pins = items.filter((i) => i.pin);
  const body = items.slice(0, items.indexOf(pins[0]) - 1);
  const text = items.filter((i) => i.kind === 'text').map((i) => i.text);
  const [key, option] = name.split(' · ');
  const outline = body[0].points;
  if (Object.hasOwn(packages, key)) {
    const [fn, n, supply] = packages[key];
    const all = Array.from({ length: n }, (_, i) => i + 1);
    const visible = all.filter(
      (i) =>
        !(option?.includes('signals') && supply.includes(i)) &&
        !((option === 'no VREF' || option === 'signals only') && i === 2),
    );
    assert.deepEqual(
      pins.map((i) => Number(i.pin)),
      visible,
      name,
    );
    assert.deepEqual(outline, rectangle(78, (n / 2) * 13 + 10), name);
    assert.ok(text.includes(key), name + ' model');
    function labelAt(pin, label, dx) {
      const matches = items.filter((i) => i.kind === 'text' && i.text === label);
      assert.equal(matches.length, 1, name + ' ' + label);
      assert.deepEqual(
        [matches[0].x, matches[0].y],
        [Math.sign(pin.x) * dx, pin.y],
        name + ' ' + label,
      );
    }
    for (const i of all) {
      const pin = pins.find((p) => p.pin === String(i));
      if (pin) labelAt(pin, pin.pin, 58);
      else assert.ok(!text.includes(String(i)), name + ' hidden ' + i);
    }
    if (fn === 'S01665') {
      const labels = [
        '1/CLR',
        '1D',
        '1CLK',
        '1/PRE',
        '1Q',
        '1/Q',
        'GND',
        '2/Q',
        '2Q',
        '2/PRE',
        '2CLK',
        '2D',
        '2/CLR',
        'VCC',
      ];
      for (const pin of pins) labelAt(pin, labels[Number(pin.pin) - 1], 26);
      for (const i of supply)
        if (!visible.includes(i)) assert.ok(!text.includes(labels[i - 1]), name);
    }
    return [[gates[fn]?.[0] ?? fn], 'package'];
  }
  if (Object.hasOwn(gates, key)) {
    const [id, mark, bubble] = gates[key];
    assert.deepEqual(
      pins.map((p) => p.pin),
      key === 'NOT' ? ['A', 'Y'] : ['A', 'B', 'Y'],
      name,
    );
    assert.deepEqual(circles(body), bubble ? [[44, 0, 6]] : [], name);
    const curved = option !== 'rectangular' && ['OR', 'NOR', 'XOR'].includes(key);
    assert.equal(body[0].closed, true, name);
    assert.equal(
      body.length,
      1 + Number(!!bubble) + Number(option === 'rectangular' || key === 'XOR'),
      name,
    );
    if (bubble) assert.equal(body.at(-1).fill, '#ffffff', name);
    for (const pad of pins) {
      const out = pad.pin === 'Y';
      const y = out || key === 'NOT' ? 0 : pad.pin === 'A' ? -14 : 14;
      const x = out ? (bubble ? 50 : 38) : curved ? -28.25 : -38;
      assert.deepEqual([pad.x, pad.y], [out ? 60 : -60, y], name);
      assert.deepEqual(
        items[items.indexOf(pad) - 1].points,
        [
          [x, y],
          [pad.x, y],
        ],
        name,
      );
    }
    if (option === 'rectangular') {
      assert.deepEqual(outline, rectangle(38, 28), name);
      assert.deepEqual([body[1].text, body[1].x, body[1].y], [mark, 0, -14], name);
      return [[id, ...(bubble ? ['S01467'] : [])], 'partial'];
    }
    assert.ok(option === undefined || option === 'alias', name);
    assert.equal(
      body.filter((i) => i.kind === 'path' && !i.closed).length,
      key === 'XOR' ? 1 : 0,
      name,
    );
    if (key === 'NOT')
      assert.deepEqual(
        outline,
        [
          [-38, -28],
          [38, 0],
          [-38, 28],
          [-38, -28],
        ],
        name,
      );
    else checkGateCurves(key, outline, body[1]?.points);
    const clause = {
      AND: '5.1-3',
      OR: '5.1-1',
      XOR: '5.1-11',
      NOT: '5.1-13',
      NAND: '5.1-17',
      NOR: '5.1-1',
    }[key];
    return [['IEEE91:' + clause, 'A00348', ...(bubble ? ['IEEE91:3.1-2'] : [])], 'partial'];
  }
  assert.ok(Object.hasOwn(other, name), 'Missing review for ' + name);
  const [ref, result] = other[name];
  const classic = option?.startsWith('classic');
  switch (key) {
    case '电阻':
      if (option)
        assert.deepEqual(
          outline.map(([, y]) => y),
          [0, 0, -10, 10, -10, 10, -10, 10, 0, 0],
        );
      else assert.deepEqual(outline, rectangle(28, 10));
      break;
    case '电容':
      assert.deepEqual(
        body.slice(1, 3).map((i) => i.points),
        [
          [
            [-5, -15],
            [-5, 15],
          ],
          [
            [5, 15],
            [5, -15],
          ],
        ],
      );
      break;
    case '电感':
      assert.equal(outline.length, 97);
      for (let i = 0; i < 4; i++) {
        const cx = 14 * i - 21;
        const arc = outline.slice(i * 24, i * 24 + 25);
        assert.deepEqual(
          [arc[0], arc[12], arc[24]].map(([x, y]) => [x, Math.abs(y)]),
          [
            [cx - 7, 0],
            [cx, 7],
            [cx + 7, 0],
          ],
        );
        for (const [j, [x, y]] of arc.entries()) {
          assert.ok(y <= 0 && Math.abs(Math.hypot(x - cx, y) - 7) < 0.001);
          if (j > 0) {
            const [u, v] = arc[j - 1];
            assert.ok(u < x && Math.hypot((u + x) / 2 - cx, (v + y) / 2) > 6.984);
          }
        }
      }
      break;
    case '直流电压源':
    case '直流电流源': {
      const voltage = key === '直流电压源';
      assert.deepEqual(circles(body), [[0, 0, 20]]);
      assert.deepEqual(
        pins.map((p) => [p.pin, p.x]),
        [
          ['1', -60],
          ['2', 60],
        ],
      );
      if (!classic)
        assert.deepEqual(
          body[3].points,
          voltage
            ? [
                [-20, 0],
                [20, 0],
              ]
            : [
                [0, -20],
                [0, 20],
              ],
        );
      const x = classic ? 9 : 32;
      const y = classic ? 0 : voltage ? -11 : -29;
      assert.deepEqual(
        body.slice(classic ? 3 : 4).map((i) => i.points),
        voltage
          ? [
              [
                [-x - 5, y],
                [-x + 5, y],
              ],
              [
                [-x, y - 5],
                [-x, y + 5],
              ],
              [
                [x - 5, y],
                [x + 5, y],
              ],
            ]
          : [
              [
                [-12, y],
                [12, y],
              ],
              [
                [5, y - 5],
                [12, y],
                [5, y + 5],
              ],
            ],
      );
      break;
    }
    case '开关':
      assert.deepEqual(circles(body), [
        [-18, 0, 3],
        [18, 0, 3],
      ]);
      assert.deepEqual(outline.at(-1), option ? [28, 0] : [16, -14]);
      break;
    case '运放':
      if (classic)
        assert.deepEqual(outline, [
          [-38, -36],
          [38, 0],
          [-38, 36],
          [-38, -36],
        ]);
      else {
        assert.deepEqual(outline, rectangle(38, 36));
        const triangle = body[3];
        assert.ok(triangle.closed);
        assert.deepEqual(triangle.points, [
          [-12, -24],
          [1.856, -16],
          [-12, -8],
          [-12, -24],
        ]);
        assert.deepEqual([body[4].text, body[4].x, body[4].y], ['∞', 16, -16]);
      }
      assert.deepEqual(
        body.slice(1, 3).map((i) => [i.text, i.x, i.y]),
        [
          ['+', -27, -14],
          ['−', -27, 14],
        ],
      );
      assert.deepEqual(
        pins.map((p) => [p.pin, p.y]),
        [
          ['IN_PLUS', -14],
          ['IN_MINUS', 14],
          ['OUT', 0],
          ...(option?.includes('signals')
            ? []
            : [
                ['V_PLUS', -60],
                ['V_MINUS', 60],
              ]),
        ],
      );
      break;
    case '端子':
      assert.deepEqual(circles(body), [[0, 0, 5]]);
      assert.equal(body[0].fill, '#ffffff');
      break;
    default:
      throw Error('Missing measurement for ' + name);
  }
  return [classic ? [] : [ref], result];
}

// Check actual output geometry before recording its hash. The fixed-side
// legends carry the observation and never change the routed netlist.
export function inspectMark(name, { geometry: { items }, svg, report }) {
  if (name === 'show' || name === 'hide') {
    const show = name === 'show';
    const rails = items.filter((i) => i.pin === 'V_PLUS' || i.pin === 'V_MINUS');
    assert.deepEqual(
      rails.map((i) => [i.pin, i.net]),
      show
        ? [
            ['V_PLUS', 'VCC'],
            ['V_MINUS', 'VEE'],
          ]
        : [],
    );
    assert.equal(
      items.some((i) => i.text?.startsWith('Supply pins hidden')),
      !show,
    );
    assert.equal(svg.includes('Supply pins hidden'), !show);
    const dots = items.filter((i) => i.kind === 'circle' && i.r === 5 && i.fill === '#08796b');
    assert.equal(dots.length, 1);
    const { x, y } = dots[0];
    assert.equal(
      items.filter((i) => i.stroke === '#08796b' && i.points?.some(([u, v]) => u === x && v === y))
        .length,
      3,
    );
    return;
  }
  const ground = 'Reference ground (SPICE node 0): GND';
  assert.equal(report.reference_ground, ground);
  assert.ok(svg.includes('data-reference-ground="' + ground + '"'));
  assert.equal(items.filter((i) => i.text === ground).length, 1);
  const connected = name === 'tee' || name === 'cross';
  const state = connected ? 'connected' : 'disconnected';
  assert.equal(report.crossings[0].resolution, state);
  const glyph = connected ? 'junction_dot' : name === 'bridge' ? 'jump_bridge' : 'plain_cross';
  assert.ok(svg.includes('>' + glyph + '</text>'));
  const [h, v, ...dots] = items.filter((i) => i.stroke === '#253447');
  const title = items.find((i) => i.text === 'x1: ' + state);
  const wires = items.find((i) => i.text === 'w1 / w2');
  const key = items.find((i) => i.text === glyph);
  const { x, y } = key;
  const mid = x - 190;
  assert.deepEqual([title.x, title.y, wires.x, wires.y], [mid - 200, y - 10, mid - 200, y + 10]);
  for (const label of [title, wires, key]) {
    assert.equal(label.fill, '#526174');
    assert.ok(
      svg.includes(
        'stroke="none" fill="' + label.fill + '" font-size="12">' + label.text + '</text>',
      ),
    );
  }
  assert.deepEqual(h.points, [
    [mid - 45, y],
    [mid + 45, y],
  ]);
  assert.deepEqual(v.points[0], [mid, name === 'tee' ? y : y - 30]);
  assert.deepEqual(v.points.at(-1), [mid, y + 30]);
  assert.equal(v.points.length, name === 'bridge' ? 23 : 2);
  if (name === 'bridge') assert.deepEqual(v.points[11], [mid + 10, y]);
  assert.deepEqual(
    dots.map((i) => [i.kind, i.x, i.y, i.r, i.fill]),
    connected ? [['circle', mid, y, 5, '#253447']] : [],
  );
}

// A page-wide maximum alone cannot tell which sample was actually checked.
export function inspectCells(sheet, report) {
  assert.equal(report.hashes['sheet.json'], hash(JSON.stringify(sheet)));
  assert.deepEqual(
    report.cells.map((c) => c.name),
    sheet.names,
  );
  assert.deepEqual(
    report.cells.map((c) => c.items),
    sheet.cellSizes,
  );
  assert.equal(
    sheet.cellSizes.reduce((a, b) => a + b),
    sheet.items.length,
  );
  for (const { name, maxSvgDelta, maxPdfDelta } of report.cells) {
    assert.ok(Number.isFinite(maxSvgDelta) && maxSvgDelta >= 0 && maxSvgDelta < 0.001, name);
    assert.ok(Number.isFinite(maxPdfDelta) && maxPdfDelta >= 0 && maxPdfDelta < 0.1, name);
  }
  assert.equal(Math.max(...report.cells.map((c) => c.maxPdfDelta)), report.maxPdfDelta);
}

function auditMarks() {
  const cases = markCases();
  const sampleNames = {
    junction: ['show', 'hide'],
    tee: ['tee'],
    cross: ['cross'],
    crossover: ['crossover', 'bridge'],
    spice_ground: ['tee', 'cross', 'crossover', 'bridge'],
    supply: ['show', 'hide'],
  };
  assert.deepEqual(Object.keys(sampleNames), Object.keys(rules.marks));
  const evidence = readFileSync(
    new URL('../docs/evidence/symbols/mechanical/marks/report.json', import.meta.url),
  );
  inspectCells(markSheet(), JSON.parse(evidence));
  const samples = Object.entries(cases).map(([name, sample], index) => {
    inspectMark(name, sample);
    return {
      name,
      cell: index + 1,
      geometry: hash(JSON.stringify(sample.geometry)),
      svg: hash(sample.svg),
      circuitikz: hash(canvasTex(sample.geometry)),
      schemdraw: hash(canvasPython(sample.geometry)),
    };
  });
  const entries = Object.entries(sampleNames).map(([name, names]) => {
    const rule = rules.marks[name];
    const refs = rule.slice(0, -2);
    for (const ref of refs)
      assert.ok(Object.hasOwn(rules.references, ref) || Object.hasOwn(rules.ieee, ref), ref);
    return {
      name,
      refs,
      status: rule.at(-2),
      cells: names.map((key) => samples.find((sample) => sample.name === key).cell),
    };
  });
  return { mechanical: hash(evidence), samples, entries };
}

export function auditLibrary() {
  const entries = symbolCases();
  const { rotations, devices, poses, pins } = inspectLibrary(entries);
  const used = new Set(
    Object.values(rules.marks)
      .flat()
      .filter((k) => /^S\d+$/.test(k)),
  );
  const mechanical = readFileSync(
    new URL('../docs/evidence/symbols/mechanical/report.json', import.meta.url),
  );
  const sheet = JSON.parse(mechanical);
  assert.deepEqual(
    sheet.cases,
    entries.map((c) => c.name),
  );
  assert.deepEqual(
    sheet.pages.map((p) => p.angle),
    rotations,
  );
  for (const page of sheet.pages) inspectCells(mechanicalSheet(page.angle), page);
  const cases = entries.map(({ name, p, styles }, index) => {
    const [refs, status] = inspectFeatures(name, scene(p, undefined, styles).items);
    const [component] = p.ir.components;
    assert.deepEqual(
      symbolReference({ component, ...styles.get(component.id) }),
      { refs, status },
      name,
    );
    for (const id of refs) {
      if (id.startsWith('IEEE')) assert.ok(Object.hasOwn(rules.ieee, id), name);
      else used.add(id);
    }
    const poses = rotations.map((angle) => {
      p.layout.parts[0].rotation = angle;
      const view = scene(p, undefined, styles);
      const data = drawing(p, view);
      return {
        geometry: [view.html, view.items],
        svg: snapshot(p, view),
        circuitikz: canvasTex(data),
        schemdraw: canvasPython(data),
      };
    });
    const digest = (key) => hash(JSON.stringify(poses.map((pose) => pose[key])));
    return {
      name,
      refs,
      status,
      cell: index + 1,
      geometry: digest('geometry'),
      outputs: {
        svg: digest('svg'),
        circuitikz: digest('circuitikz'),
        schemdraw: digest('schemdraw'),
      },
    };
  });
  assert.deepEqual([...used].sort(), Object.keys(rules.references).sort());
  assert.equal(new Set(cases.map((c) => c.name)).size, cases.length);
  return {
    sources: hash(references),
    pages: Object.fromEntries(
      Object.entries({ ...rules.references, ...rules.ieee }).map(([id, values]) => [
        id,
        values.slice(0, -1),
      ]),
    ),
    rules: hash(read('current.yaml')),
    mechanical: hash(mechanical),
    marks: auditMarks(),
    devices,
    poses,
    pins,
    rotations,
    cases,
  };
}
if (import.meta.main) {
  if (process.argv[2]) checkSources(process.argv[2]);
  console.log(JSON.stringify(auditLibrary(), null, 2));
}
