import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';
import { symbolReference } from '../packages/render/symbol-reference.js';
import { scene } from '../packages/editor/draw.js';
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
    else {
      // D-shaped gates close with a straight vertical back. OR-family backs arc inward.
      const straight = key === 'AND' || key === 'NAND';
      assert.deepEqual(
        outline.filter(([, y]) => y === 0),
        straight
          ? [[38, 0]]
          : [
              [38, 0],
              [-25, 0],
            ],
        name,
      );
      assert.deepEqual(outline[0], [-38, -28], name);
      if (straight) assert.deepEqual(outline.at(-2), [-38, 28], name);
    }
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

export function auditLibrary() {
  const entries = symbolCases();
  const { rotations, devices, poses, pins } = inspectLibrary(entries);
  const used = new Set(
    Object.values(rules.marks)
      .flat()
      .filter((k) => /^S\d+$/.test(k)),
  );
  const cases = entries.map(({ name, p, styles }) => {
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
    const images = rotations.map((angle) => {
      p.layout.parts[0].rotation = angle;
      const { html, items } = scene(p, undefined, styles);
      return [html, items];
    });
    return { name, refs, status, geometry: hash(JSON.stringify(images)) };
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
    mechanical: hash(
      readFileSync(new URL('../docs/evidence/symbols/mechanical/report.json', import.meta.url)),
    ),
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
