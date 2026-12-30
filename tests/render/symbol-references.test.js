import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { applyReadingConfirmation, createIRRevision } from '../../packages/core/ir-lifecycle.js';
import { LOGIC_STYLES } from '../../packages/core/logic-styles.js';
import { parseReaderResult, readerPrompt } from '../../packages/reader/index.js';
import { renderSchematic } from '../../packages/render/index.js';
import { symbolCases } from '../../scripts/check-symbols.mjs';

const audit = (name) =>
  JSON.parse(
    readFileSync(new URL('../../docs/standards-audit/' + name + '.json', import.meta.url)),
  );
const cases = symbolCases();
function circuit(name) {
  const { p } = cases.find((entry) => entry.name === name);
  return {
    ...structuredClone(p.ir),
    ir_version: 'schematic-ir/1.0',
    document_id: 'test-reference',
    read_status: 'born-digital',
    source: { kind: 'generated' },
    interpretation: { detected_families: ['unknown'], crossing_convention: 'unknown' },
    observations: { wires: [], crossings: [] },
    uncertainties: [],
  };
}

test('source and edition review stays bound to the checked reference pack', () => {
  const report = audit('report');
  const checked = audit('reference-check');
  assert.equal(report.sources, checked.sources);
  assert.equal(report.rules, checked.rules);
  assert.equal(Object.keys(report.pages).length, checked.project_references);
  assert.equal(checked.boxes, 3424);
  for (const c of report.cases) {
    assert.equal(c.refs.length === 0, c.status === 'compatibility');
    for (const key of c.refs) assert.ok(Object.hasOwn(report.pages, key), key);
  }
});

test('Reader cues and all six short aliases follow the actual rendered shape on every backend', () => {
  const prompt = readerPrompt();
  const report = audit('report');
  for (const [gate, mark] of Object.entries({
    AND: '&',
    OR: '≥1',
    XOR: '=1',
    NOT: '1',
    NAND: '&',
    NOR: '≥1',
  })) {
    const ir = circuit(gate + ' · alias');
    const [component] = ir.components;
    delete component.device_class;
    component.symbol_origin = { candidate_families: ['IEEE'], confidence: 1 };
    const before = structuredClone(ir);
    const rectangular = report.cases.find((c) => c.name === gate + ' · rectangular');
    assert.ok(
      prompt.includes(
        `"${mark}" ${rectangular.refs.includes('S01467') ? 'with' : 'without'} output bubble → logic_basic.${gate.toLowerCase()} (${rectangular.refs[0]})`,
      ),
    );
    for (const backend of ['svg', 'circuitikz', 'schemdraw']) {
      for (const style of Object.values(LOGIC_STYLES)) {
        const result = renderSchematic(ir, {
          backend,
          preset: 'custom',
          symbol_instance_overrides: { [component.id]: style },
        });
        const [row] = result.report.components;
        const expected =
          style.style === 'rectangular' ? rectangular : report.cases.find((c) => c.name === gate);
        assert.equal(row.logic_shape, style.style);
        assert.equal(row.symbol_origin.system, style.system);
        assert.equal(
          result.warnings.some((warning) => /IEC 60617.*2025.*2026/.test(warning)),
          style.system === 'IEC',
        );
        assert.deepEqual(row.symbol_reference, { status: 'partial', refs: expected.refs });
        assert.equal(result.report.requires_standards_audit, true);
        if (style.style === 'rectangular')
          assert.ok(result.svg.includes('>' + (mark === '&' ? '&amp;' : mark) + '</text>'));
      }
    }
    assert.deepEqual(ir, before);
  }
});

function review(ir, abstractGates = []) {
  const input = JSON.stringify({ ...ir, source: { kind: 'screenshot' } });
  const state = createIRRevision(parseReaderResult(input, 'fixture'));
  return applyReadingConfirmation(state, {
    expectedRevision: state.revision,
    expectedHash: state.hash,
    abstractGates,
    note: 'Synthetic pin review',
  });
}

test('a gate needs exactly its signal pins even when the Reader lists no wires', () => {
  for (const name of ['XOR', 'XOR · alias', 'NOT', 'NOT · alias']) {
    const ir = circuit(name);
    const [gate] = ir.components;
    const alias = name.endsWith('alias');
    if (alias) delete gate.device_class;
    assert.equal(review(ir, alias ? [gate.id] : []).ir.read_status, 'author-confirmed');
    const pins = gate.terminals;
    for (const pin of Object.keys(pins).concat('extra')) {
      gate.terminals = { ...pins };
      if (pin === 'extra') gate.terminals.extra = pins.A;
      else delete gate.terminals[pin];
      assert.throws(() => review(ir), { code: 'IR_READING_INCOMPLETE' }, name + ' ' + pin);
      assert.throws(() => review(ir, [gate.id]), { code: 'IR_PATCH_INVALID' });
      assert.throws(() => renderSchematic(ir), { code: 'RENDER_UNSUPPORTED' });
    }
  }
});

test('a chip cannot be drawn or confirmed as a bare gate', () => {
  const ir = circuit('XOR');
  const [gate] = ir.components;
  gate.device_kind = 'chip';
  assert.throws(() => review(ir), { code: 'IR_READING_INCOMPLETE' });
  assert.throws(() => review(ir, [gate.id]), { code: 'IR_PATCH_INVALID' });
  assert.throws(() => renderSchematic(ir), { code: 'RENDER_UNSUPPORTED' });
  const nand = circuit('SN74HC00N');
  assert.deepEqual(review(nand).ir.components, nand.components);
  assert.throws(() => review(nand, [nand.components[0].id]), { code: 'IR_PATCH_INVALID' });
});

test('inverter SVG nets follow A and Y regardless of terminal order and rotation', () => {
  for (const name of ['NOT', 'NOT · alias']) {
    const ir = circuit(name);
    const [gate] = ir.components;
    const { A, Y } = gate.terminals;
    for (const terminals of [
      { A, Y },
      { Y, A },
    ]) {
      gate.terminals = terminals;
      for (const rotation of [0, 90, 180, 270]) {
        const layout = { parts: [{ id: gate.id, x: 0, y: 0, rotation }] };
        const { svg } = renderSchematic(ir, { layout });
        assert.ok(svg.includes(`data-component="${gate.id}" data-net-1="${A}" data-net-2="${Y}"`));
        assert.ok(svg.includes(`data-pin="A" data-net="${A}"`));
        assert.ok(svg.includes(`data-pin="Y" data-net="${Y}"`));
      }
    }
  }
});

test('classic, compatibility and package scopes cannot be upgraded by input metadata', () => {
  const ir = JSON.parse(
    readFileSync(new URL('../fixtures/rlc-series-parallel.ir.json', import.meta.url)),
  );
  const result = renderSchematic(ir, { backend: 'svg', preset: 'ieee-classic' });
  const refs = Object.fromEntries(result.report.components.map((c) => [c.id, c.symbol_reference]));
  assert.deepEqual(refs.C1.refs, ['IEEE315:2.2.1']);
  assert.deepEqual(refs.L1.refs, ['IEEE315:6.2.1', 'IEEE315A:6.2.1']);
  assert.deepEqual(refs.V1, { status: 'compatibility', refs: [] });
  ir.components.find((c) => c.id === 'R1').package_units = { A: { foo: 'x' } };
  assert.throws(() => renderSchematic(ir, { backend: 'svg' }), { code: 'RENDER_UNSUPPORTED' });
  const nand = circuit('SN74HC00N');
  const [chip] = nand.components;
  assert.throws(
    () =>
      renderSchematic(nand, {
        backend: 'svg',
        symbol_instance_overrides: { [chip.id]: LOGIC_STYLES.gbt },
      }),
    { code: 'RENDER_INSTANCE_OVERRIDE_INVALID' },
  );
  const xor = circuit('XOR');
  xor.components[0].symbol_reference = { status: 'approved', refs: ['not-a-reference'] };
  assert.deepEqual(renderSchematic(xor, { backend: 'svg' }).report.components[0].symbol_reference, {
    status: 'partial',
    refs: ['IEEE91:5.1-11', 'A00348'],
  });
});
