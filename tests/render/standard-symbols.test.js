import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { scene } from '../../packages/editor/draw.js';
import { renderSchematic } from '../../packages/render/index.js';
import { symbolCases } from '../../scripts/check-symbols.mjs';
import { auditLibrary, inspectFeatures } from '../../scripts/check-standard-symbols.mjs';

test('each current shape and its rotated SVG and mechanical evidence have a recorded review', () => {
  const file = new URL('../../docs/standards-audit/report.json', import.meta.url);
  assert.deepEqual(auditLibrary(), JSON.parse(readFileSync(file)));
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
    ['XOR', (a) => (a[1].closed = true)],
    ['NOT', (a) => a[1].x++],
    ['直流电流源', (a) => (a[4].points[1][0] *= -1)],
    ['运放', (a) => (a[1].text = '−')],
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
