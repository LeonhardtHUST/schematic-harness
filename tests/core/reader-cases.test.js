import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { hasOpenQuestions } from '../../packages/core/crossing-targets.js';
import {
  applyCrossingConfirmation,
  applyReadingConfirmation,
  createIRRevision,
  digestRecord,
  validateIRRevision,
} from '../../packages/core/ir-lifecycle.js';
import { packageTemplates, registerTemplate } from '../../packages/logic-devices/sn74hc.js';
import { parseReaderResult } from '../../packages/reader/index.js';
import { renderSchematic } from '../../packages/render/index.js';

const read = (file) => JSON.parse(readFileSync(new URL(file, import.meta.url)));
const mixed = () => read('../../docs/evidence/symbols/mixed-reader.txt');
const reader = (ir) => parseReaderResult(JSON.stringify(ir), 'fixture');
const note = 'Synthetic review fixture';

function review(ir) {
  const state = createIRRevision(reader(ir));
  return applyReadingConfirmation(state, {
    expectedRevision: state.revision,
    expectedHash: state.hash,
    note,
  });
}

test('crossing decisions cannot answer symbol or sheet family questions, even on replay', () => {
  for (const target of [
    'S2',
    'X1',
    'crossings.X1',
    'observations.crossings.X1',
    'interpretation.detected_families',
  ]) {
    const ir = mixed();
    const crossing = ir.observations.crossings.find((c) => c.id === 'X1');
    const [connection, family] = ir.uncertainties;
    if (target === 'S2' || target === 'interpretation.detected_families')
      crossing.id = connection.target = target;
    else if (target !== 'X1') {
      ir.components[1].symbol_observation = target;
      ir.observations.symbols.find((s) => s.id === 'S2').id = target;
    }
    if (target.startsWith('crossings.')) delete family.alternatives;
    family.target = target;
    ir.uncertainties = [connection, family];
    assert.throws(() => reader(ir), { code: 'READER_INVALID_IR' }, target);
    crossing.user_confirmation = { kind: 'user-confirmation', note };
    crossing.resolution = connection.resolution_status = family.resolution_status = 'disconnected';
    ir.read_status = 'author-confirmed';
    assert.equal(hasOpenQuestions(ir), true, target);
    const state = { ir, hash: digestRecord(ir), revision: 0, history: [] };
    assert.throws(() => validateIRRevision(state), { code: 'IR_INVALID' }, target);
  }
});

test('legacy crossing aliases remain reviewable when there is no symbol question', () => {
  for (const target of ['X1', 'crossings.X1', 'observations.crossings.X1']) {
    const ir = mixed();
    const [connection] = ir.uncertainties;
    ir.uncertainties = [connection];
    connection.target = target;
    if (target === 'X1')
      ir.observations.symbols[0].id = ir.components[0].symbol_observation = target;
    else delete connection.alternatives;
    const state = createIRRevision(reader(ir));
    const next = applyCrossingConfirmation(state, {
      expectedRevision: state.revision,
      expectedHash: state.hash,
      crossingId: 'X1',
      resolution: 'disconnected',
      evidence: { kind: 'user-confirmation', note },
      note,
    });
    assert.equal(hasOpenQuestions(next.ir), false);
    assert.equal(validateIRRevision(next), next);
  }
});

function unwired(name = 'sn74hc00n-quad') {
  const ir = read(`../fixtures/${name}.ir.json`);
  ir.source = { kind: 'screenshot' };
  delete ir.interpretation.convention_verified;
  ir.observations = { wires: [], crossings: [] };
  return ir;
}

test('all modeled SN74HC packages need the actual signal pins and unit table before review', () => {
  for (const template of [...packageTemplates(), registerTemplate()]) {
    const ir = unwired();
    const chip = { ...template, id: 'U1' };
    ir.components = [chip];
    for (const pin of Object.keys(chip.terminals)) chip.terminals[pin] = pin;
    ir.nets = Object.fromEntries([...Object.keys(chip.terminals), 'LO', 'HI'].map((n) => [n, {}]));
    chip.power_unit_connections = { 7: 'LO', 14: 'HI' };
    const confirmed = review(ir);
    assert.deepEqual(confirmed.ir.components, [chip]);
    assert.equal(validateIRRevision(confirmed), confirmed);
    for (const pin of Object.keys(chip.terminals)) {
      const missing = structuredClone(ir);
      delete missing.components[0].terminals[pin];
      assert.throws(
        () => review(missing),
        { code: 'IR_READING_INCOMPLETE' },
        chip.value + '.' + pin,
      );
    }
    const unit = chip.package_units.A;
    if (chip.value === 'SN74HC74N') unit.Q = unit.D;
    else unit.Y = unit.A;
    assert.throws(() => review(ir), { code: 'IR_READING_INCOMPLETE' }, chip.value);
  }
});

test('malformed signal and supply assignments block a new review and a rehashed old one', () => {
  const ir = unwired();
  const confirmed = review(ir);
  for (const mutate of [
    (c) => delete c.terminals['1'],
    (c) => (c.package_units.A.Y = '2'),
    (c) => (c.power_unit_connections['14'] = c.power_unit_connections['7']),
    (c) => delete c.power_unit_connections['14'],
  ]) {
    const bad = structuredClone(ir);
    mutate(bad.components[0]);
    assert.throws(() => review(bad), { code: 'IR_READING_INCOMPLETE' });
    const stale = structuredClone(confirmed);
    mutate(stale.ir.components[0]);
    stale.hash = stale.history[0].hash = digestRecord(stale.ir);
    assert.throws(() => validateIRRevision(stale), { code: 'IR_READING_INCOMPLETE' });
  }
});

test('a value or package label cannot hide a missing gate input, and unknown chips stay generic', () => {
  const ir = unwired();
  ir.components[0].value = 'other-chip';
  assert.equal(review(ir).ir.read_status, 'author-confirmed');
  for (const fields of [{ value: 'AND' }, { package_id: 'U1' }]) {
    ir.components = [
      {
        id: 'G1',
        type: 'logic.and',
        device_class: 'logic',
        terminals: { A: 'IN_A', Y: 'OUT' },
        ...fields,
      },
    ];
    assert.throws(() => review(ir), { code: 'IR_READING_INCOMPLETE' });
  }
});

test('review and preview reject missing pins even with no wire observations', () => {
  for (const name of [
    'lm393p-pullups',
    'ads8681w-domains',
    'opamp-inverting',
    'opamp-noninverting',
    'rlc-series-parallel',
    'current-source-preview',
  ]) {
    const ir = unwired(name);
    const confirmed = review(ir);
    assert.deepEqual(validateIRRevision(confirmed).ir.components, ir.components);
    for (const [index, c] of ir.components.entries()) {
      for (const table of ['terminals', 'power_terminals']) {
        for (const pin of Object.keys(c[table] ?? {})) {
          const bad = structuredClone(ir);
          delete bad.components[index][table][pin];
          const target = `${name} ${c.id}.${pin}`;
          assert.throws(() => review(bad), { code: 'IR_READING_INCOMPLETE' }, target);
          assert.throws(
            () => renderSchematic(reader(bad), { backend: 'svg' }),
            { code: 'RENDER_UNSUPPORTED' },
            target,
          );
        }
      }
    }
  }
});

test('fixed comparator and ADC roles also guard old Reader records during replay', () => {
  for (const [name, mutate] of [
    ['lm393p-pullups', (c) => (c.package_units.A.IN_PLUS = '2')],
    ['lm393p-pullups', (c) => (c.power_terminals['4'] = c.power_terminals['8'])],
    ['lm393p-pullups', (c) => delete c.required_supply_pins],
    ['ads8681w-domains', (c) => (c.terminal_roles['2'] = 'REFCAP')],
    ['ads8681w-domains', (c) => (c.terminals['2'] = c.terminals['4'])],
    ['ads8681w-domains', (c) => (c.power_terminals['3'] = c.power_terminals['15'])],
    ['ads8681w-domains', (c) => c.required_supply_pins.pop()],
  ]) {
    const ir = unwired(name);
    const stale = structuredClone(review(ir));
    mutate(ir.components[0]);
    assert.throws(() => review(ir), { code: 'IR_READING_INCOMPLETE' });
    mutate(stale.ir.components[0]);
    stale.hash = stale.history[0].hash = digestRecord(stale.ir);
    assert.throws(() => validateIRRevision(stale), { code: 'IR_READING_INCOMPLETE' });
  }
});

test('literal polarity, ADC warnings and custom device models survive review', () => {
  const voltage = unwired('rlc-series-parallel');
  const adc = unwired('ads8681w-domains');
  const opamp = unwired('opamp-inverting');
  const unknown = unwired('lm393p-pullups');
  voltage.components[0].terminals = { '-': 'GND', '+': 'VIN' };
  adc.components[0].terminals['2'] = adc.components[0].power_terminals['16'];
  opamp.components[0].model = { name: 'user-supplied' };
  unknown.components[0].value = 'unmodeled-comparator';
  delete unknown.components[0].package_units;
  for (const ir of [voltage, adc, opamp, unknown]) {
    const confirmed = review(ir);
    assert.deepEqual(validateIRRevision(confirmed).ir.components, ir.components);
  }
  assert.doesNotThrow(() => renderSchematic(reader(voltage), { backend: 'svg' }));
  assert.throws(() => renderSchematic(reader(opamp), { backend: 'svg' }), {
    code: 'RENDER_UNSUPPORTED',
  });
});

test('terminal, switch and voltage symbols require the full set of matching pin names', () => {
  for (const [type, terminals, invalid] of [
    ['connector.terminal', { 1: 'VIN' }, { 2: 'VIN' }],
    ['switch_control.spst', { 1: 'VIN', 2: 'GND' }, { 1: 'VIN' }],
    ['energy.dc_voltage_source', { '+': 'VIN', '-': 'GND' }, { '+': 'VIN', 2: 'GND' }],
  ]) {
    const ir = unwired('current-source-preview');
    ir.components = [{ id: 'X1', type, terminals }];
    if (type === 'switch_control.spst') ir.components[0].state = 'open';
    assert.deepEqual(review(ir).ir.components, ir.components);
    ir.components[0].terminals = invalid;
    assert.throws(() => review(ir), { code: 'IR_READING_INCOMPLETE' });
    assert.throws(() => renderSchematic(reader(ir), { backend: 'svg' }), {
      code: 'RENDER_UNSUPPORTED',
    });
  }
});
