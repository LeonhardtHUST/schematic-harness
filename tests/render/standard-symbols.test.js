import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { scene } from '../../packages/editor/draw.js';
import { prepare } from '../../packages/editor/model.js';
import { gateStyles } from '../../packages/workbench/symbols.js';
import { renderSchematic } from '../../packages/render/index.js';
import { symbolCases } from '../../scripts/check-symbols.mjs';
import { auditLibrary, inspectFeatures } from '../../scripts/check-standard-symbols.mjs';

test('each current shape and its rotated SVG and mechanical evidence have a recorded review', () => {
  const file = new URL('../../docs/standards-audit/report.json', import.meta.url);
  assert.deepEqual(auditLibrary(), JSON.parse(readFileSync(file)));
});
test('switching presets keeps passive, source and op amp body paths identical to SVG export', () => {
  const paths = (html) =>
    [...html.matchAll(/<g data-component="([^"]+)"[^>]*>([\s\S]*?)<\/g>/g)].map(([, id, body]) => [
      id,
      [...body.matchAll(/<path d="([^"]+)"/g)].map(([, d]) => d),
    ]);
  const preset = { value: 'default' };
  let styles;
  const panel = gateStyles({ replaceChildren() {} }, preset, (map) => (styles = map));
  for (const name of ['rlc-series-parallel', 'opamp-inverting', 'current-source-preview']) {
    const file = new URL('../fixtures/' + name + '.ir.json', import.meta.url);
    const ir = JSON.parse(readFileSync(file));
    const project = prepare({ ir });
    for (const variant of ['default', 'ieee-classic', 'legacy-textbook', 'default']) {
      preset.value = variant;
      panel.refresh(ir);
      const preview = paths(scene(project, undefined, styles).html);
      assert.equal(preview.length, ir.components.length);
      assert.deepEqual(preview, paths(renderSchematic(ir, panel.options()).svg));
    }
  }
});

test('neither strict preset releases any reviewed component on any backend', () => {
  const inputs = new Map(symbolCases().map((c) => [JSON.stringify(c.p.ir), c]));
  assert.equal(inputs.size, 30);
  for (const { name, p } of inputs.values()) {
    const ir = {
      ...p.ir,
      ir_version: 'schematic-ir/1.0',
      document_id: 'audit',
      read_status: 'born-digital',
      source: { kind: 'generated' },
      interpretation: { detected_families: ['unknown'], crossing_convention: 'unknown' },
      observations: { wires: [], crossings: [] },
      uncertainties: [],
    };
    for (const preset of ['gbt-strict', 'iec-standard'])
      for (const backend of ['svg', 'schemdraw', 'circuitikz'])
        assert.throws(
          () => renderSchematic(ir, { preset, backend }),
          { code: 'SYMBOL_UNVERIFIED' },
          [name, preset, backend].join(' '),
        );
  }
});
test('detect wrong functions, polarity, direction, bubbles, contacts and clock pin labels', () => {
  const entries = symbolCases();
  for (const [expected, actual] of [
    ['AND', 'OR'],
    ['NOR', 'NAND'],
    ['SN74HC00N', 'SN74HC02N'],
  ]) {
    const { p, styles } = entries.find((c) => c.name === actual);
    assert.throws(
      () => inspectFeatures(expected, scene(p, undefined, styles).items),
      { code: 'ERR_ASSERTION' },
      expected,
    );
  }
  for (const [name, mutate] of [
    ['AND · rectangular', (a) => (a[1].text = '≥1')],
    ['NOT · rectangular', (a) => (a[1].y = 0)],
    ['XOR', (a) => (a[1].closed = true)],
    ['XOR', (a) => (a[1].points[9][0] += 0.5)],
    ['XOR', (a) => (a[2].points[0][0] -= 8)],
    ['AND', (a) => (a[0].points[8][0] += 0.2)],
    ['NAND', (a) => (a[0].points[10][1] += 0.2)],
    ['NOR', (a) => (a[1].fill = '#000000')],
    ['NOR', (a) => (a[0].points[9][1] += 0.1)],
    ['OR', (a) => (a[0].points[47][0] += 0.1)],
    ['AND · rectangular', (a) => (a[0].closed = false)],
    ['NOT', (a) => a[1].x++],
    ['电感', (a) => (a[0].points[12][1] = -9)],
    ['电感', (a) => (a[0].points[4][0] += 0.2)],
    ['直流电压源', (a) => (a[3].points[1][0] = 18)],
    ['直流电压源', (a) => (a[5].points[1][0] *= -1)],
    [
      '直流电流源',
      (a) =>
        (a[3].points = [
          [-20, 0],
          [20, 0],
        ]),
    ],
    ['直流电流源', (a) => (a[5].points[1][0] *= -1)],
    ['运放', (a) => (a[1].text = '−')],
    ['运放', (a) => (a[3].closed = false)],
    ['运放 · signals', (a) => (a[4].text = '1')],
    ['运放 · signals', (a) => (a[0].points[1][1] = 0)],
    ['开关', (a) => (a[0].points.at(-1)[1] = 0)],
    ['端子', (a) => (a[0].fill = '#000000')],
    ['SN74HC74N', (a) => (a.find((i) => i.text === '2CLK').text = '1CLK')],
    ['SN74HC74N', (a) => (a.find((i) => i.text === '1D').y -= 26)],
    ['SN74HC74N', (a) => (a.find((i) => i.text === '2').y -= 26)],
  ]) {
    const { p, styles } = entries.find((c) => c.name === name);
    const { items } = scene(p, undefined, styles);
    mutate(items);
    assert.throws(() => inspectFeatures(name, items), { code: 'ERR_ASSERTION' }, name);
  }
});

test('the default and classic source marks stay aligned with their terminals at all rotations', () => {
  const url = new URL('../fixtures/current-source-preview.ir.json', import.meta.url);
  for (const voltage of [true, false]) {
    const ir = JSON.parse(readFileSync(url));
    const [part] = ir.components;
    if (voltage) {
      part.type = 'energy.dc_voltage_source';
      part.id = 'V1';
      part.spice_value = 'DC 5';
    }
    const before = structuredClone(ir);
    for (const preset of ['default', 'ieee-classic']) {
      const classic = preset === 'ieee-classic';
      for (const rotation of [0, 90, 180, 270]) {
        const layout = { parts: [{ id: part.id, x: 0, y: 0, rotation }] };
        const { svg, report } = renderSchematic(ir, { backend: 'svg', preset, layout });
        assert.ok(svg.includes('rotate(' + rotation + ')'));
        assert.deepEqual(report.components[0].terminals, { 1: 'VIN', 2: 'GND' });
        assert.equal(svg.includes('d="M-20 0L20 0"'), !classic && voltage);
        assert.equal(svg.includes('d="M0 -20L0 20"'), !classic && !voltage);
        if (voltage) {
          const plus = classic ? 'M-9 -5L-9 5' : 'M-32 -16L-32 -6';
          const minus =
            rotation % 180
              ? classic
                ? 'M9 -5L9 5'
                : 'M32 -16L32 -6'
              : classic
                ? 'M4 0L14 0'
                : 'M27 -11L37 -11';
          assert.ok(svg.includes(plus) && svg.includes(minus));
        } else {
          assert.ok(svg.includes(classic ? 'M5 -5L12 0L5 5' : 'M5 -34L12 -29L5 -24'));
        }
      }
    }
    assert.deepEqual(ir, before);
  }
});

test('the gain and input signs stay upright in the editor and both mechanical exports', () => {
  for (const { name, p, styles } of symbolCases().filter((row) =>
    ['运放', '运放 · signals'].includes(row.name),
  )) {
    for (const angle of [90, 180, 270]) {
      p.layout.parts[0].rotation = angle;
      const view = scene(p, undefined, styles);
      const editor = scene(p, { selected: new Set() }, styles);
      const labels = view.items.filter((item) => ['+', '−', '∞'].includes(item.text));
      assert.deepEqual(
        labels.map((i) => [i.text, i.angle]),
        [
          ['+', 0],
          ['−', 0],
          ['∞', 0],
        ],
        name,
      );
      for (const source of [view.html, editor.html]) {
        const signs = Array.from(
          source.matchAll(/<text [^>]+transform="rotate\((-?\d+) [^)]+\)"[^>]*>([+−∞])<\/text>/gu),
        );
        assert.deepEqual(
          signs.map((m) => [m[2], Number(m[1])]),
          labels.map((i) => [i.text, -angle]),
          name,
        );
      }
    }
  }
});
