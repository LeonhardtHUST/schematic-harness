import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  checkPowerIntegrity,
  compareTerminalReadback,
  exportSpice,
  hashIR,
  resolvePower,
  topologyFingerprint,
  validateIRLifecycle,
} from '../../packages/core/index.js';
import { renderSchematic } from '../../packages/render/index.js';

const load = (name) =>
  JSON.parse(readFileSync(new URL(`../fixtures/opamp-${name}.ir.json`, import.meta.url), 'utf8'));

// Independent expectations: no network or pin list is derived from the input fixture.
const circuits = {
  inverting: {
    VIN: [['RIN', '1']],
    GND: [['U1', 'IN_PLUS']],
    FB: [
      ['U1', 'IN_MINUS'],
      ['RIN', '2'],
      ['RF', '2'],
    ],
    VOUT: [
      ['U1', 'OUT'],
      ['RF', '1'],
    ],
    VCC: [['U1', 'V_PLUS']],
    VEE: [['U1', 'V_MINUS']],
  },
  noninverting: {
    VIN: [['U1', 'IN_PLUS']],
    GND: [['RG', '2']],
    FB: [
      ['U1', 'IN_MINUS'],
      ['RG', '1'],
      ['RF', '2'],
    ],
    VOUT: [
      ['U1', 'OUT'],
      ['RF', '1'],
    ],
    VCC: [['U1', 'V_PLUS']],
    VEE: [['U1', 'V_MINUS']],
  },
};

const anchors = {
  IN_PLUS: [-60, -14, -38, -14],
  IN_MINUS: [-60, 14, -38, 14],
  OUT: [60, 0, 38, 0],
  V_PLUS: [0, -60, 0, -36],
  V_MINUS: [0, 60, 0, 36],
};
function visiblePins(svg, classic = false) {
  const body = svg.match(/<g data-component="U1"[^>]*>([\s\S]*?)<\/g>/)[1];
  assert.match(body, />\+<\/text>/);
  assert.match(body, />−<\/text>/);
  const pins = new Map();
  for (const [, pin, net, x, y] of body.matchAll(
    /<circle data-pin="([^"]+)" data-net="([^"]+)" cx="([^"]+)" cy="([^"]+)"/g,
  )) {
    assert.ok(!pins.has(pin));
    const [u, v, a, b] = anchors[pin];
    assert.deepEqual([Number(x), Number(y)], [u, v]);
    const edgeY = pin.startsWith('V_') && classic ? b / 2 : b;
    assert.ok(body.includes('d="M' + a + ' ' + edgeY + 'L' + u + ' ' + v + '"'));
    assert.ok(svg.includes('>' + net + '</text>'));
    pins.set(pin, net);
  }
  return pins;
}
function assertPin(pins, pin, net) {
  assert.equal(pins.get(pin), net);
}
function checkGeometry(result, show) {
  const { source, svg, format } = result;
  const [left, top] = svg
    .match(/viewBox="([^"]+)"/)[1]
    .split(' ')
    .map(Number);
  const [x, y] = svg
    .match(/data-component="U1"[^>]*translate\(([^)]+)\)/)[1]
    .split(' ')
    .map(Number);
  const point = ([a, b]) => [a - left, top - b];
  const tex = ([a, b]) => '(' + a * 0.75 + 'bp,' + b * 0.75 + 'bp)';
  const stroke = (points) => {
    const translated = points.map(point);
    const expected =
      format === 'py'
        ? 'fig.poly(' + JSON.stringify(translated) + ','
        : translated.map(tex).join(' -- ') + ';';
    assert.ok(source.includes(expected), expected);
  };
  const wires = Array.from(
    svg.matchAll(/<g fill="none" stroke="#08796b"><path d="([^"]+)"/g),
    (m) =>
      m[1]
        .slice(1)
        .split('L')
        .map((pair) => pair.split(' ').map(Number)),
  );
  assert.equal(wires.length, 4);
  for (const path of wires) stroke(path);
  const feedback = wires.find((path) => path[0][0] === x + 60 && path[0][1] === y);
  assert.equal(feedback.length, 4);
  assert.equal(feedback.at(-1)[0], x + 60);
  assert.ok(feedback.at(-1)[1] > y);
  const tap = wires.find((path) => path[0][0] === x - 60 && path[0][1] === y + 14).at(-1);
  assert.equal(
    wires.filter((path) => path.some(([a, b]) => a === tap[0] && b === tap[1])).length,
    3,
  );
  for (const [pin, [u, v, a, b]] of Object.entries(anchors)) {
    const end = point([x + u, y + v]);
    const dot =
      format === 'py'
        ? 'fig.circle((' + end.join(', ') + '), 2.5,'
        : tex(end) + ' circle[radius=1.875bp]';
    const visible = show || !pin.startsWith('V_');
    assert.equal(source.includes(dot), visible, dot);
    if (visible)
      stroke([
        [x + a, y + b],
        [x + u, y + v],
      ]);
  }
}

for (const [name, expected] of Object.entries(circuits)) {
  const groups = () =>
    Object.entries(expected).map(([net, terminals]) => ({
      terminals: terminals.map((terminal) => [...terminal]),
      referenceGround: net === 'GND',
    }));

  test(`T02 ${name} preserves input polarity, feedback and separated supplies`, () => {
    const ir = load(name);
    const report = validateIRLifecycle(ir);
    assert.deepEqual(report.topology.ambiguous_crossings, []);
    assert.deepEqual(Object.keys(ir.nets).sort(), Object.keys(expected).sort());
    assert.deepEqual(
      Object.fromEntries(
        report.topology.groups.map(({ pins, net_labels }) => {
          assert.equal(net_labels.length, 1);
          return [net_labels[0], pins];
        }),
      ),
      Object.fromEntries(
        Object.entries(expected).map(([net, pins]) => [
          net,
          pins.map((pin) => pin.join('.')).sort(),
        ]),
      ),
    );
    assert.equal(report.topology.groups.length, 6);
    assert.equal(compareTerminalReadback(ir, groups()).matches, true);
  });

  test(`T02 ${name} showing or hiding supply pins leaves IR and source networks intact`, () => {
    const ir = load(name);
    const original = structuredClone(ir);
    const hash = hashIR(ir);
    const fingerprint = topologyFingerprint(ir);
    const context = {
      diagram_context: 'analog_analysis',
      device_class: 'independently_powered_ic',
    };
    for (const supply_pins of ['show', 'hide']) {
      const presentation = resolvePower(context, { supply_pins });
      assert.equal(presentation.display.supply_pins, supply_pins);
      assert.deepEqual(checkPowerIntegrity(ir, context), []);
      assert.equal(hashIR(ir), hash);
      assert.equal(topologyFingerprint(ir), fingerprint);
      assert.equal(compareTerminalReadback(ir, groups()).matches, true);
    }
    assert.deepEqual(ir, original);
    // Hiding the view cannot substitute for the negative rail connection.
    ir.components.find(({ id }) => id === 'U1').power_terminals.V_MINUS = null;
    assert.match(
      checkPowerIntegrity(ir, { diagram_context: 'engineering_schematic' }).join('\n'),
      /unresolved supply terminal V_MINUS/,
    );
  });

  test(`T02 ${name} SVG draws actual signal polarity and supply terminals without altering connectivity`, () => {
    const ir = load(name),
      original = structuredClone(ir);
    const fingerprint = topologyFingerprint(ir);
    for (const supply_pins of ['show', 'hide']) {
      const result = renderSchematic(ir, {
        preset: 'default',
        backend: 'svg',
        powerPresentation: {
          diagram_context: 'analog_analysis',
          user_settings: { supply_pins, hidden_power_annotation: 'show' },
        },
      });
      assert.equal(result.format, 'svg');
      const pins = visiblePins(result.svg);
      assertPin(pins, 'IN_PLUS', name === 'inverting' ? 'GND' : 'VIN');
      assertPin(pins, 'IN_MINUS', 'FB');
      assertPin(pins, 'OUT', 'VOUT');
      if (supply_pins === 'show') {
        assertPin(pins, 'V_PLUS', 'VCC');
        assertPin(pins, 'V_MINUS', 'VEE');
        assert.doesNotMatch(result.svg, />Supply pins hidden/);
      } else {
        assert.equal(pins.has('V_PLUS'), false);
        assert.equal(pins.has('V_MINUS'), false);
        assert.match(result.svg, />Supply pins hidden[^<]*</);
      }
      const component = result.report.components.find(({ id }) => id === 'U1');
      assert.deepEqual(component.terminals, original.components[0].terminals);
      assert.deepEqual(component.power_terminals, { V_PLUS: 'VCC', V_MINUS: 'VEE' });
      assert.equal(result.report.claim_strict_compliance, false);
      assert.equal(result.report.requires_standards_audit, true);
      assert.ok(
        result.warnings.some((warning) => /unverified|candidate|audit|未核验/i.test(warning)),
      );
      assert.equal(topologyFingerprint(ir), fingerprint);
      assert.deepEqual(ir, original);
    }
  });

  test(`T02 ${name} other non-strict presets still disclose generic unverified SVG`, () => {
    for (const preset of ['custom', 'ieee-classic', 'legacy-textbook']) {
      const result = renderSchematic(load(name), { backend: 'svg', preset });
      assertPin(
        visiblePins(result.svg, preset === 'ieee-classic'),
        'IN_PLUS',
        name === 'inverting' ? 'GND' : 'VIN',
      );
      assert.equal(result.report.claim_strict_compliance, false);
      assert.equal(result.report.requires_standards_audit, true);
      assert.ok(
        result.warnings.some((warning) => /unverified|candidate|audit|未核验/i.test(warning)),
      );
    }
  });

  test(`T02 ${name} hidden annotation follows explicit display policy`, () => {
    const result = renderSchematic(load(name), {
      backend: 'svg',
      preset: 'default',
      powerPresentation: {
        diagram_context: 'analog_analysis',
        user_settings: { supply_pins: 'hide', hidden_power_annotation: 'hide' },
      },
    });
    assert.doesNotMatch(result.svg, />Supply pins hidden/);
    assert.equal(visiblePins(result.svg).has('V_PLUS'), false);
    assert.equal(visiblePins(result.svg).has('V_MINUS'), false);
  });

  test(`T02 ${name} engineering drawing cannot hide supplies without a documented power unit`, () => {
    assert.throws(
      () =>
        renderSchematic(load(name), {
          backend: 'svg',
          preset: 'default',
          powerPresentation: {
            diagram_context: 'engineering_schematic',
            user_settings: { supply_pins: 'hide' },
          },
        }),
      { code: 'RENDER_UNSUPPORTED' },
    );
  });

  for (const pin of ['IN_PLUS', 'IN_MINUS', 'OUT', 'V_PLUS', 'V_MINUS']) {
    for (const failure of ['missing', 'disconnected']) {
      test(`T02 ${name} refuses ${failure} ${pin} instead of inventing a connection`, () => {
        const ir = load(name);
        const table = pin.startsWith('V_')
          ? ir.components[0].power_terminals
          : ir.components[0].terminals;
        if (failure === 'missing') delete table[pin];
        else table[pin] = null;
        // Remove the corresponding observation so the fixture tests required
        // terminal handling rather than merely an unknown observed reference.
        for (const wire of ir.observations.wires)
          wire.pins = wire.pins.filter((ref) => ref !== `U1.${pin}`);
        assert.throws(() => renderSchematic(ir, { backend: 'svg', preset: 'default' }));
      });
    }
  }

  for (const table of ['terminals', 'power_terminals']) {
    test(`T02 ${name} refuses an extra logical pin in ${table}`, () => {
      const ir = load(name);
      ir.components[0][table].EXTRA = 'VCC';
      assert.throws(() => renderSchematic(ir, { backend: 'svg', preset: 'default' }), {
        code: 'RENDER_UNSUPPORTED',
      });
    });
  }

  for (const backend of ['schemdraw', 'circuitikz']) {
    test(`T02 ${name} ${backend} draws signal, feedback and supply leads at their canvas positions`, () => {
      const ir = load(name),
        original = structuredClone(ir);
      for (const [supply_pins, hidden_power_annotation] of [
        ['show', 'show'],
        ['hide', 'show'],
        ['hide', 'hide'],
      ]) {
        const result = renderSchematic(ir, {
          backend,
          preset: 'default',
          powerPresentation: {
            diagram_context: 'analog_analysis',
            user_settings: { supply_pins, hidden_power_annotation },
          },
        });
        assert.equal(result.format, backend === 'schemdraw' ? 'py' : 'tex');
        assert.equal(result.report.source_execution, 'not-executed');
        checkGeometry(result, supply_pins === 'show');
        assert.equal(
          result.source.includes('Supply pins hidden'),
          supply_pins === 'hide' && hidden_power_annotation === 'show',
        );
        for (const net of ['VCC', 'VEE'])
          assert.equal(result.source.includes(net), supply_pins === 'show');
        for (const text of [
          'FB',
          'VOUT',
          'GND',
          'VIN',
          '10 kΩ',
          '20 kΩ',
          'RF',
          name === 'inverting' ? 'RIN' : 'RG',
        ])
          assert.ok(result.source.includes(text));
        assert.doesNotMatch(result.source, /\\write18|pdflatex|dvisvgm|subprocess/);
        const component = result.report.components.find(({ id }) => id === 'U1');
        assert.deepEqual(component.terminals, original.components[0].terminals);
        assert.deepEqual(component.power_terminals, { V_PLUS: 'VCC', V_MINUS: 'VEE' });
        assert.equal(result.report.claim_strict_compliance, false);
        assert.equal(result.report.requires_standards_audit, true);
        assert.equal(result.report.topology_fingerprint, topologyFingerprint(original));
        assert.deepEqual(ir, original);
      }
    });
  }

  test(`T02 ${name} does not substitute an unsupported glyph or SPICE model`, () => {
    const ir = load(name);
    for (const backend of ['svg', 'circuitikz', 'schemdraw']) {
      assert.throws(() => renderSchematic(ir, { backend, preset: 'gbt-strict' }), {
        code: 'SYMBOL_UNVERIFIED',
      });
    }
    assert.throws(() => exportSpice(ir), /unsupported component\/model: U1 type=analog\.opamp/);
  });
}

test('T02 negative-feedback and positive-input assignments distinguish the variants', () => {
  const groups = Object.entries(circuits.inverting).map(([net, terminals]) => ({
    terminals: terminals.map((terminal) => [...terminal]),
    referenceGround: net === 'GND',
  }));
  const report = compareTerminalReadback(load('noninverting'), groups);
  assert.equal(report.matches, false);
  assert.ok(
    report.missingGroups.some(({ terminals }) =>
      terminals.some(([id, pin]) => id === 'U1' && pin === 'IN_PLUS'),
    ),
  );
});
