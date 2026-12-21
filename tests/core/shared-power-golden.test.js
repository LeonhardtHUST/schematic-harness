import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  checkPowerIntegrity,
  compareTerminalReadback,
  exportSpice,
  hashIR,
  resolvePower,
  runERC,
  topologyFingerprint,
  validateIRLifecycle,
} from '../../packages/core/index.js';
import { renderSchematic } from '../../packages/render/index.js';

const fixture = () =>
  JSON.parse(readFileSync(new URL('../fixtures/sn74hc00n-quad.ir.json', import.meta.url), 'utf8'));

// Pin roles from TI's SN74HC00 PDIP pin table; network assignments are a
// separate author-defined circuit, not an application circuit from the datasheet.
const units = {
  A: { A: '1', B: '2', Y: '3' },
  B: { A: '4', B: '5', Y: '6' },
  C: { A: '9', B: '10', Y: '8' },
  D: { A: '12', B: '13', Y: '11' },
};
const expectedNets = {
  IN_A: ['1'],
  IN_B: ['2'],
  IN_C: ['5'],
  IN_D: ['10'],
  IN_E: ['13'],
  Y1: ['3', '4'],
  Y2: ['6', '9'],
  Y3: ['8', '12'],
  OUT: ['11'],
  GND: ['7'],
  VCC: ['14'],
};
const groups = () =>
  Object.entries(expectedNets).map(([net, pins]) => ({
    terminals: pins.map((pin) => ['U1', pin]),
    referenceGround: net === 'GND',
  }));

test('T08 four NAND units use one physical 14-pin package and one shared power pair', () => {
  const ir = fixture();
  assert.equal(ir.components.length, 1);
  const [ic] = ir.components;
  assert.equal(ic.id, 'U1');
  assert.equal(ic.type, 'logic_basic.nand');
  assert.equal(ic.value, 'SN74HC00N');
  assert.deepEqual(ic.package_units, units);
  assert.deepEqual(ic.power_unit_connections, { 7: 'GND', 14: 'VCC' });
  assert.deepEqual(ic.required_supply_pins, ['7', '14']);
  assert.deepEqual(Object.keys(ic.power_terminals ?? {}), []);
  assert.deepEqual(
    [...Object.keys(ic.terminals), ...Object.keys(ic.power_unit_connections)]
      .map(Number)
      .sort((a, b) => a - b),
    Array.from({ length: 14 }, (_, i) => i + 1),
  );
  const { topology } = validateIRLifecycle(ir);
  assert.equal(topology.groups.length, 11);
  assert.deepEqual(topology.ambiguous_crossings, []);
  assert.deepEqual(
    Object.fromEntries(
      topology.groups.map(({ net_labels, pins }) => {
        assert.equal(net_labels.length, 1);
        return [net_labels[0], pins];
      }),
    ),
    Object.fromEntries(
      Object.entries(expectedNets).map(([net, pins]) => [
        net,
        pins.map((pin) => `U1.${pin}`).sort(),
      ]),
    ),
  );
  assert.equal(compareTerminalReadback(ir, groups()).matches, true);
  assert.equal(runERC(ir).valid, true);
});

test('T08 display choices retain the shared supply in IR, without claiming rendering', () => {
  const ir = fixture();
  const before = structuredClone(ir);
  const fingerprint = topologyFingerprint(ir);
  const hash = hashIR(ir);
  for (const supply_pins of ['show', 'hide']) {
    for (const shared_power_unit of ['inline', 'separate']) {
      const report = resolvePower(
        {
          diagram_context: 'engineering_schematic',
          device_class: 'independently_powered_ic',
          device_kind: 'logic_gate_ic',
        },
        { supply_pins, shared_power_unit },
      );
      assert.equal(report.display.supply_pins, supply_pins);
      assert.equal(report.display.shared_power_unit, shared_power_unit);
      assert.deepEqual(checkPowerIntegrity(ir, report), []);
      assert.equal(compareTerminalReadback(ir, groups()).matches, true);
      assert.equal(topologyFingerprint(ir), fingerprint);
      assert.equal(hashIR(ir), hash);
    }
  }
  assert.deepEqual(ir, before);
});

test('T08 an incomplete or contradictory shared VCC mapping stays invalid', () => {
  const incomplete = fixture();
  delete incomplete.components[0].power_unit_connections['14'];
  assert.ok(
    runERC(incomplete).findings.some(
      ({ code, message }) => code === 'POWER_INTEGRITY' && message.includes('14 not mapped'),
    ),
  );
  const conflict = fixture();
  conflict.components[0].power_terminals = { 14: 'GND' };
  const erc = runERC(conflict);
  assert.equal(erc.valid, false);
  assert.ok(
    erc.findings.some(
      ({ code, message }) =>
        code === 'POWER_INTEGRITY' && message.includes('conflicting supply terminal 14'),
    ),
  );
  assert.throws(() => exportSpice(conflict), /conflicting terminal assignments/);
});

test('T08 a swapped shared supply or omitted supply terminal does not match', () => {
  const swapped = groups();
  const positive = swapped.at(-1);
  const ground = swapped.at(-2);
  [positive.terminals, ground.terminals] = [ground.terminals, positive.terminals];
  assert.equal(compareTerminalReadback(fixture(), swapped).matches, false);
  const omitted = compareTerminalReadback(fixture(), groups().slice(0, -1));
  assert.equal(omitted.matches, false);
  assert.deepEqual(omitted.missingTerminals, [['U1', '14']]);
});

const renderPreview = (
  ir,
  supply_pins,
  shared_power_unit,
  hidden_power_annotation = 'show',
  diagram_context = 'analog_analysis',
) =>
  renderSchematic(ir, {
    backend: 'svg',
    preset: 'default',
    powerPresentation: {
      diagram_context,
      user_settings: {
        supply_pins,
        shared_power_unit,
        hidden_power_annotation,
        ground_references: 'show',
      },
    },
  });
function assertVisiblePin(svg, pin, net) {
  const body = /<g data-component="U1"[^>]*>([\s\S]*?)<\/g>/.exec(svg)?.[1];
  assert.ok(body);
  const matches = [
    ...body.matchAll(
      new RegExp(`<circle data-pin="${pin}" data-net="([^"]+)" cx="(-?\\d+)" cy="(-?\\d+)"`, 'g'),
    ),
  ];
  assert.equal(matches.length, 1, 'one physical pin ' + pin);
  const [, actual, x, y] = matches[0];
  assert.equal(actual, net);
  const side = Math.sign(Number(x));
  assert.ok(body.includes(`d="M${78 * side} ${y}L${x} ${y}"`), 'pin lead attached ' + pin);
  assert.match(body, new RegExp(`<text [^>]*x="${58 * side}" y="${y}"[^>]*>${pin}</text>`));
  assert.ok(svg.includes('>' + net + '</text>'), 'visible net ' + net);
}
for (const shared_power_unit of ['inline', 'separate']) {
  for (const supply_pins of ['show', 'hide']) {
    test(`T08 SVG four units ${shared_power_unit}/${supply_pins} preserve one package and its real pins`, () => {
      const ir = fixture(),
        before = structuredClone(ir),
        fingerprint = topologyFingerprint(ir);
      const result = renderPreview(ir, supply_pins, shared_power_unit);
      assert.equal(result.format, 'svg');
      assert.equal([...result.svg.matchAll(/data-component="U1"/g)].length, 1);
      for (const unit of Object.values(units)) {
        for (const pin of Object.values(unit)) {
          const net = Object.entries(expectedNets).find(([, pins]) => pins.includes(pin))[0];
          assertVisiblePin(result.svg, pin, net);
        }
      }
      if (supply_pins === 'show') {
        assertVisiblePin(result.svg, '7', 'GND');
        assertVisiblePin(result.svg, '14', 'VCC');
        assert.doesNotMatch(result.svg, />(?:U1: )?Supply pins hidden/);
      } else {
        assert.doesNotMatch(result.svg, /data-pin="(?:7|14)"/);
        assert.match(result.svg, />(?:U1: )?Supply pins hidden[^<]*</);
      }
      assert.equal(result.report.components.length, 1);
      const [component] = result.report.components;
      assert.equal(component.id, 'U1');
      assert.deepEqual(component.terminals, before.components[0].terminals);
      assert.deepEqual(component.power_unit_connections, { 7: 'GND', 14: 'VCC' });
      assert.deepEqual(component.package_units, units);
      assert.equal(component.supply_pins_rendered, supply_pins === 'show');
      assert.equal(result.report.topology_fingerprint, fingerprint);
      assert.equal(result.report.claim_strict_compliance, false);
      assert.equal(result.report.requires_standards_audit, true);
      assert.equal(topologyFingerprint(ir), fingerprint);
      assert.deepEqual(ir, before);
    });
  }
  test(`T08 SVG ${shared_power_unit} hidden annotation can be omitted`, () => {
    const result = renderPreview(fixture(), 'hide', shared_power_unit, 'hide');
    assert.doesNotMatch(
      result.svg,
      />(?:U1: )?Supply pins hidden|data-pin="(?:7|14)"|data-package-power=/,
    );
  });
}
test('T08 one numbered package routes all NAND outputs without inventing extra pins', () => {
  const { svg, report } = renderPreview(fixture(), 'show', 'separate');
  assert.equal([...svg.matchAll(/<circle data-pin=/g)].length, 14);
  for (const [unit, net] of Object.entries({ A: 'Y1', B: 'Y2', C: 'Y3', D: 'OUT' })) {
    const pin = units[unit].Y;
    assertVisiblePin(svg, pin, net);
    assert.equal(report.components[0].package_units[unit].Y, pin);
  }
  const { symbol_origin, audit_records } = report.components[0];
  assert.equal(symbol_origin.audit, 'not-registered');
  assert.equal(symbol_origin.standard, null);
  assert.equal(symbol_origin.symbol_identifier, undefined);
  assert.ok(audit_records.includes('device.sn74hc00n.quad-nand'));
});

test('T08 node-zero legend follows the visible shared power unit, not the request alone', () => {
  const ir = fixture();
  const shown = renderPreview(ir, 'show', 'separate');
  const hidden = renderPreview(ir, 'hide', 'separate');
  const engineering = renderPreview(ir, 'hide', 'separate', 'show', 'engineering_schematic');
  for (const result of [shown, engineering]) {
    assertVisiblePin(result.svg, '7', 'GND');
    assert.match(result.svg, /Reference ground \(SPICE node 0\): GND/u);
  }
  assert.doesNotMatch(hidden.svg, /Reference ground \(SPICE node 0\)/u);
  assert.equal(hidden.report.components[0].power_unit_connections['7'], 'GND');
  assert.equal(engineering.report.topology_fingerprint, hidden.report.topology_fingerprint);
});

test('T08 engineering hide requires an explicitly separate rendered power unit', () => {
  const result = renderPreview(fixture(), 'hide', 'separate', 'show', 'engineering_schematic');

  assertVisiblePin(result.svg, '7', 'GND');
  assertVisiblePin(result.svg, '14', 'VCC');
  assert.equal(result.report.components[0].power_presentation.display.supply_pins, 'hide');
  assert.equal(result.report.components[0].supply_pins_rendered, true);
  assert.throws(() => renderPreview(fixture(), 'hide', 'inline', 'show', 'engineering_schematic'), {
    code: 'RENDER_UNSUPPORTED',
  });
});
for (const [name, mutate] of [
  [
    'missing units',
    (ic) => {
      delete ic.package_units;
    },
  ],
  [
    'swapped input mapping',
    (ic) => {
      ic.package_units.A.A = '2';
      ic.package_units.A.B = '1';
    },
  ],
  [
    'wrong output',
    (ic) => {
      ic.package_units.C.Y = '9';
    },
  ],
  [
    'extra unit',
    (ic) => {
      ic.package_units.E = { A: '1', B: '2', Y: '3' };
    },
  ],
  [
    'wrong package value',
    (ic) => {
      ic.value = 'SN74HC00D';
    },
  ],
  [
    'missing supply',
    (ic) => {
      delete ic.power_unit_connections['14'];
    },
  ],
  [
    'conflicting supply',
    (ic) => {
      ic.power_terminals = { 14: 'GND' };
    },
  ],
]) {
  test(`T08 SVG refuses ${name} instead of guessing physical package connectivity`, () => {
    const ir = fixture();
    mutate(ir.components[0]);
    assert.throws(() => renderPreview(ir, 'show', 'separate'));
  });
}

test('T08 canvas sources preserve the numbered chip while strict glyph and SPICE models stay blocked', () => {
  const ir = fixture();
  for (const backend of ['svg', 'circuitikz', 'schemdraw']) {
    const result = renderSchematic(ir, { backend });
    assert.equal(result.report.layout, 'editor-canvas');
    assert.equal(result.report.source_execution, 'not-executed');
    assert.equal(result.report.topology_fingerprint, topologyFingerprint(ir));
    if (backend !== 'svg') {
      assert.ok(result.source.includes(ir.components[0].value));
      assert.equal(result.svg, renderSchematic(ir, { backend: 'svg' }).svg);
    }
    assert.throws(() => renderSchematic(ir, { backend, preset: 'gbt-strict' }), {
      code: 'SYMBOL_UNVERIFIED',
    });
  }
  assert.throws(() => exportSpice(ir), /unsupported component\/model: U1 type=logic_basic\.nand/);
});
