import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { branchDots } from '../../packages/editor/branches.js';
import { scene } from '../../packages/editor/draw.js';
import { prepare } from '../../packages/editor/model.js';
import { renderSchematic } from '../../packages/render/index.js';
import { canvasPython } from '../../packages/render/canvas-python.js';
import { canvasTex } from '../../packages/render/canvas-tex.js';
import { fanoutGates } from '../../scripts/check-symbols.mjs';
import { markCases, markSheet, mixedSheet } from '../../scripts/check-mechanical-symbols.mjs';
import { inspectMark } from '../../scripts/check-standard-symbols.mjs';

const dots = (p) =>
  scene(p)
    .items.filter((i) => i.fill === '#072e34')
    .map((i) => [i.x, i.y])
    .sort((a, b) => a[1] - b[1]);

test('a four-load net has three visible tees, with no inferred joins at two crossings', () => {
  const { ir, options } = fanoutGates();
  const original = structuredClone(ir);
  const p = prepare({ ir, layout: options.layout });
  const expected = [
    [180, -84],
    [180, 0],
    [180, 56],
  ];
  assert.deepEqual(dots(p), expected);
  const interactive = scene(p, { selected: new Set(['G1']) });
  assert.equal(interactive.html.match(/fill="#072e34"/g).length, 3);
  for (const backend of ['svg', 'schemdraw', 'circuitikz']) {
    const { svg } = renderSchematic(ir, { ...options, backend });
    for (const [x, y] of expected)
      assert.ok(svg.includes(`cx="${x}" cy="${y}" r="3" fill="#072e34"`));
    assert.doesNotMatch(svg, /cx="180" cy="(?:-56|84)"/);
  }
  assert.deepEqual(ir, original);
  const feeds = p.layout.wires.filter((w) => w.a.includes('"Y"'));
  const link = p.layout.wires.find((w) => w.a.includes('"A"'));
  for (const w of feeds) [w.a, w.b] = [w.b, w.a];
  p.layout.wires.reverse();
  assert.deepEqual(dots(p), expected);
  // An unrelated route touching the first tee must not hide the other two.
  link.bends.push({ x: 155, y: -84 }, { x: 203, y: -56 });
  assert.deepEqual(dots(p), expected.slice(1));
});

test('common trunks survive extra controls, turns and reversed coordinates', () => {
  const wires = ['b', 'c', 'd'].map((b) => ({ a: 'a', b }));
  const paths = [
    [
      [0, 0],
      [5, 0],
      [10, 0],
      [10, 20],
      [30, 20],
    ],
    [
      [0, 0],
      [10, 0],
      [10, 5],
      [10, 10],
      [20, 10],
    ],
    [
      [0, 0],
      [10, 0],
      [10, 20],
      [0, 20],
    ],
  ];
  for (const turn of [false, true])
    for (const sx of [-1, 1])
      for (const sy of [-1, 1]) {
        const rotate = ([x, y]) => (turn ? { x: sx * y, y: sy * x } : { x: sx * x, y: sy * y });
        const result = branchDots(
          wires,
          paths.map((p) => p.map(rotate)),
          new Set(['a']),
        );
        assert.deepEqual(
          new Set(result.map(({ x, y }) => ({ x, y }))),
          new Set(
            [
              [10, 10],
              [10, 20],
            ].map(rotate),
          ),
        );
      }
  // Oppositely oriented independent routes intersecting at a bend have no common pin.
  assert.deepEqual(
    branchDots(
      [
        { a: 'x', b: 'y' },
        { a: 'p', b: 'q' },
      ],
      [
        [
          { x: 0, y: 5 },
          { x: 10, y: 5 },
        ],
        [
          { x: 5, y: 0 },
          { x: 5, y: 5 },
          { x: 5, y: 10 },
        ],
      ],
      new Set(),
    ),
    [],
  );
});

for (const [name, build] of [
  ['fanout', () => mixedSheet(fanoutGates())],
  ['marks', markSheet],
])
  test(name + ' graphics bind each readback to the current backend sources', () => {
    const file = (n) =>
      readFileSync(
        new URL('../../docs/evidence/symbols/mechanical/' + name + '/' + n, import.meta.url),
      );
    const { hashes, maxPdfDelta } = JSON.parse(file('report.json'));
    const sha = (v) => createHash('sha256').update(v).digest('hex');
    const sheet = build();
    assert.ok(maxPdfDelta < 0.1);
    assert.equal(sha(JSON.stringify(sheet)), hashes['sheet.json']);
    assert.equal(sha(canvasTex(sheet)), hashes['diagram.tex']);
    assert.equal(sha(canvasPython(sheet)), hashes['diagram.py']);
    for (const asset of ['diagram.svg', 'diagram.pdf'])
      assert.equal(sha(file(asset)), hashes[asset]);
  });

test('individual mark checks reject lost or invented connections and supply pins', () => {
  const cases = markCases();
  for (const [name, example] of Object.entries(cases)) {
    inspectMark(name, example);
    const { items } = example.geometry;
    const visible = (i) => i.fill === '#253447' && i.kind === 'circle';
    switch (name) {
      case 'tee':
        items.find((i) => i.stroke === '#253447' && i.points?.[0][0] === 350).points[0][1] -= 30;
        break;
      case 'cross':
        items.splice(items.findIndex(visible), 1);
        break;
      case 'bridge':
        items.find((i) => i.points?.length === 23).points[11][0] -= 10;
        break;
      case 'crossover':
        items.push({ kind: 'circle', stroke: '#253447', fill: '#253447', r: 5, x: 350, y: 173 });
        break;
      case 'show':
        items.find((i) => i.pin === 'V_PLUS').net = 'VEE';
        break;
      case 'hide':
        items.find((i) => i.text?.startsWith('Supply pins')).text = '';
        break;
    }
    assert.throws(() => inspectMark(name, example), assert.AssertionError);
  }
});
