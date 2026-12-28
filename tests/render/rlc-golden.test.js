import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { validateIR } from '../../packages/core/data.js';
import { topologyFingerprint, validateIRLifecycle } from '../../packages/core/index.js';
import { exportSpice } from '../../packages/core/spice.js';
import { renderSchematic } from '../../packages/render/index.js';

const FIXTURE = new URL('../fixtures/rlc-series-parallel.ir.json', import.meta.url);
const IR = JSON.parse(readFileSync(FIXTURE, 'utf8'));
const clone = () => JSON.parse(JSON.stringify(IR));

// Independent hand-written gold values. None of these is derived from the IR,
// a renderer report, or a generated netlist.
const COMPONENTS = [
  {
    id: 'V1',
    type: 'energy.dc_voltage_source',
    pin1: 'VIN',
    pin2: 'GND',
    spice_value: 'DC 10',
    label: '10 V',
  },
  {
    id: 'R1',
    type: 'passive.resistor',
    pin1: 'VIN',
    pin2: 'VOUT',
    spice_value: '100',
    label: '100 Ω',
  },
  {
    id: 'L1',
    type: 'passive.inductor',
    pin1: 'VOUT',
    pin2: 'GND',
    spice_value: '10m',
    label: '10 mH',
  },
  {
    id: 'C1',
    type: 'passive.capacitor',
    pin1: 'VOUT',
    pin2: 'GND',
    spice_value: '100n',
    label: '100 nF',
  },
];
const NET_COUNT = 3;
const GROUND_NET = 'GND';
const SPICE_GROUND_NODE = '0';
const GROUND_LEGEND = 'Reference ground (SPICE node 0): ';
function legends(result) {
  const pattern =
    result.format === 'tex'
      ? /^\\node\[.*?\] at \([^,]+,(-?[\d.]+)bp\) \{Reference ground \(SPICE node 0\): ([^{}]*)\};$/gm
      : /^label\([^,]+, (-?[\d.]+), "Reference ground \(SPICE node 0\): ([^"]*)", /gm;
  return [...result.source.matchAll(pattern)].map(([, y, net]) => ({ y: Number(y), net }));
}
const EXPECTED_SPICE = [
  '* dsh-schematic generated from verified IR; models limited to R/C/L/V/I',
  'V1 VIN 0 DC 10',
  'R1 VIN VOUT 100',
  'L1 VOUT 0 10m',
  'C1 VOUT 0 100n',
  '.end',
  '',
].join('\n');

/** Parse a generated netlist into semantic entries without reusing exporter data. */
function parseSpice(netlist) {
  const lines = netlist.split('\n');
  assert.match(lines[0], /^\* /, 'first line is a comment');
  assert.equal(lines.at(-1), '', 'netlist ends with a newline');
  assert.equal(lines.at(-2), '.end', 'netlist ends with .end');
  const elements = [];
  for (const line of lines.slice(1, -2)) {
    const match = /^([A-Za-z][A-Za-z0-9_]*)\s+(\S+)\s+(\S+)\s+(.+)$/.exec(line);
    assert.ok(match, `unexpected SPICE line: ${line}`);
    elements.push({ ref: match[1], node1: match[2], node2: match[3], value: match[4] });
  }
  return elements;
}

/** Extract the per-component SVG groups emitted by the built-in renderer. */
function componentGroups(svg) {
  const pattern =
    /<g\b[^>]*data-component="([^"]+)"[^>]*transform="translate\(([-.\d]+) ([-.\d]+)\) rotate\((\d+)\)"[^>]*>([\s\S]*?)<\/g>/g;
  return new Map(
    [...svg.matchAll(pattern)].map(([, id, x, y, angle, content]) => [
      id,
      { x: Number(x), y: Number(y), angle: Number(angle), content },
    ]),
  );
}

const paths = ({ content }) =>
  [...content.matchAll(/<path d="M([^"]+)"/g)].map(([, path]) =>
    path
      .replace(/Z$/, '')
      .split('L')
      .map((point) => point.split(' ').map(Number)),
  );
const wires = (svg) =>
  [...svg.matchAll(/<g fill="none" stroke="#08796b"><path d="M([^"]+)"/g)].map(([, path]) =>
    path.split('L').map((point) => point.split(' ').map(Number)),
  );

// Recover conductivity from the two ends of each drawn trace. Interior
// crossings never connect traces, even where the polylines visually intersect.
function checkPinGroups(svg) {
  const groups = componentGroups(svg);
  const neighbours = new Map();
  for (const trace of wires(svg)) {
    for (const [a, b] of [
      [trace[0], trace.at(-1)],
      [trace.at(-1), trace[0]],
    ]) {
      const key = a.join(',');
      if (!neighbours.has(key)) neighbours.set(key, new Set());
      neighbours.get(key).add(b.join(','));
    }
  }
  const roots = new Map();
  for (const { id, pin1, pin2 } of COMPONENTS) {
    const { x, y, angle, content } = groups.get(id);
    const c = Math.round(Math.cos((angle * Math.PI) / 180)),
      s = Math.round(Math.sin((angle * Math.PI) / 180));
    const pads = [...content.matchAll(/<circle\b[^>]*cx="(-?60)" cy="0"/g)].map(([, v]) =>
      Number(v),
    );
    assert.deepEqual(pads, [-60, 60]);
    for (const [i, net] of [pin1, pin2].entries()) {
      const key = [x + c * pads[i], y + s * pads[i]].join(',');
      assert.ok(neighbours.has(key), id + ' terminal ' + (i + 1) + ' is open');
      const reachable = new Set([key]);
      for (const point of reachable) for (const next of neighbours.get(point)) reachable.add(next);
      if (!roots.has(net)) roots.set(net, reachable);
      assert.deepEqual(roots.get(net), reachable, id + ' belongs to ' + net);
    }
  }
  assert.equal(roots.size, NET_COUNT);
  const all = [...roots.values()].flatMap((set) => [...set]);
  assert.equal(new Set(all).size, all.length, 'distinct networks have no shared trace endpoints');
}

test('golden fixture is a born-digital series-R parallel-L/C circuit with one source', () => {
  assert.equal(IR.ir_version, 'schematic-ir/1.0');
  assert.equal(IR.read_status, 'born-digital');
  assert.deepEqual(validateIR(IR), { valid: true, errors: [] });

  assert.equal(IR.components.length, COMPONENTS.length);
  for (const [index, expected] of COMPONENTS.entries()) {
    const component = IR.components[index];
    assert.equal(component.id, expected.id);
    assert.equal(component.type, expected.type);
    assert.deepEqual(component.terminals, { 1: expected.pin1, 2: expected.pin2 });
    assert.equal(component.spice_value, expected.spice_value);
  }
  assert.equal(IR.components[1].value, '100 Ω');
  assert.equal(IR.components[2].value, '10 mH');
  assert.equal(IR.components[3].value, '100 nF');

  // The source feeds a series resistor; L and C are parallel from VOUT to ground.
  const [v1, r1, l1, c1] = IR.components;
  assert.equal(v1.terminals['1'], r1.terminals['1']);
  assert.equal(r1.terminals['2'], l1.terminals['1']);
  assert.equal(r1.terminals['2'], c1.terminals['1']);
  assert.deepEqual(
    { 1: l1.terminals['1'], 2: l1.terminals['2'] },
    { 1: c1.terminals['1'], 2: c1.terminals['2'] },
  );

  assert.deepEqual(Object.keys(IR.nets).sort(), ['GND', 'VIN', 'VOUT']);
  assert.equal(Object.keys(IR.nets).length, NET_COUNT);
  const grounds = Object.entries(IR.nets).filter(([, meta]) => meta.spice_ground === true);
  assert.deepEqual(
    grounds.map(([name]) => name),
    [GROUND_NET],
  );
});

test('generated SPICE matches the independent RLC netlist and terminal map', () => {
  const netlist = exportSpice(clone());
  assert.equal(netlist, EXPECTED_SPICE);

  const elements = parseSpice(netlist);
  assert.deepEqual(
    elements.map(({ ref, node1, node2, value }) => ({ ref, node1, node2, value })),
    COMPONENTS.map((component) => ({
      ref: component.id,
      node1: component.pin1 === GROUND_NET ? SPICE_GROUND_NODE : component.pin1,
      node2: component.pin2 === GROUND_NET ? SPICE_GROUND_NODE : component.pin2,
      value: component.spice_value,
    })),
  );

  // Net count and a single SPICE ground are read back from the parsed netlist.
  const nets = new Set(elements.flatMap(({ node1, node2 }) => [node1, node2]));
  assert.equal(nets.size, NET_COUNT);
  assert.deepEqual([...nets].sort(), ['0', 'VIN', 'VOUT']);
  const groundNodes = [...nets].filter((node) => node === SPICE_GROUND_NODE);
  assert.deepEqual(groundNodes, [SPICE_GROUND_NODE]);
  assert.equal(
    elements.filter(({ node1, node2 }) => node1 === GROUND_NET || node2 === GROUND_NET).length,
    0,
  );
  assert.equal(
    elements.filter(
      ({ node1, node2 }) => node1 === SPICE_GROUND_NODE || node2 === SPICE_GROUND_NODE,
    ).length,
    3,
  );
});

test('built-in SVG is self-contained and carries the golden terminals and labels', () => {
  const result = renderSchematic(clone(), { backend: 'svg', preset: 'default' });
  assert.equal(result.format, 'svg');
  assert.equal(result.report.source_execution, 'not-executed');
  assert.equal(result.report.electrical_netlist_unchanged, true);
  assert.equal(result.report.claim_strict_compliance, false);
  assert.equal(result.report.requires_standards_audit, true);
  assert.ok(result.warnings.some((warning) => warning.includes('candidate')));
  assert.deepEqual(result.report.unresolved_crossings, []);

  const svg = result.svg;
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.ok(svg.endsWith('</svg>'));
  assert.equal(svg.match(/<svg\b/g).length, 1, 'exactly one root SVG document');
  assert.doesNotMatch(svg, /<script\b/i);
  assert.doesNotMatch(svg, /<image\b/i);
  assert.doesNotMatch(svg, /\bhref=/i);
  assert.doesNotMatch(svg, /\bxlink:/i);
  assert.doesNotMatch(svg, /url\((?!data:font\/woff2;base64,)/i);
  assert.equal(result.report.layout, 'editor-canvas');
  assert.equal(svg, renderSchematic(clone(), { backend: 'svg', layout: {} }).svg);
  const groups = componentGroups(svg);
  assert.deepEqual(
    [...groups.keys()],
    COMPONENTS.map((c) => c.id),
  );
  for (const { id, pin1, pin2, label } of COMPONENTS) {
    assert.deepEqual(result.report.components.find((c) => c.id === id).terminals, {
      1: pin1,
      2: pin2,
    });
    assert.ok(svg.includes('>' + id + '</text>') && svg.includes('>' + label + '</text>'));
  }
  checkPinGroups(svg);
  assert.match(groups.get('V1').content, /<circle\b[^>]*r="20"/);
  const [coil, ...leads] = paths(groups.get('L1'));
  assert.deepEqual(
    coil.filter(([, y]) => y === -7),
    [
      [-21, -7],
      [-7, -7],
      [7, -7],
      [21, -7],
    ],
  );
  assert.deepEqual(leads, [
    [
      [-28, 0],
      [-60, 0],
    ],
    [
      [28, 0],
      [60, 0],
    ],
  ]);
  assert.deepEqual(
    paths(groups.get('C1')).filter(([[x], [u]]) => x === u),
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
});

test('resistor leads touch the selected body and candidates do not claim standards approval', () => {
  const ir = clone();
  for (const [options, system] of [
    [{ preset: 'default' }, 'GB/T'],
    [
      {
        preset: 'custom',
        category_overrides: { passive: { system: 'IEC', standard: 'IEC 60617:2026 DB' } },
      },
      'IEC',
    ],
    [{ preset: 'ieee-classic' }, 'IEEE'],
  ]) {
    const result = renderSchematic(ir, { backend: 'svg', ...options });
    const [body, left, right] = paths(componentGroups(result.svg).get('R1'));
    assert.deepEqual(left, [
      [-28, 0],
      [-60, 0],
    ]);
    assert.deepEqual(right, [
      [28, 0],
      [60, 0],
    ]);
    if (system === 'IEEE') {
      assert.deepEqual(body[0], left[0]);
      assert.deepEqual(body.at(-1), right[0]);
      assert.ok(body.some(([, y]) => y > 0) && body.some(([, y]) => y < 0));
    } else
      assert.deepEqual(body, [
        [-28, -10],
        [28, -10],
        [28, 10],
        [-28, 10],
      ]);
    for (const { symbol_origin: origin } of result.report.components.filter((c) =>
      c.type.startsWith('passive.'),
    )) {
      assert.equal(origin.system, system);
      assert.equal(origin.audit, 'pending-per-symbol');
      assert.equal(origin.symbol_identifier, undefined);
      if (system === 'IEC') assert.equal(origin.standard, 'IEC 60617:2026 DB');
    }
    assert.equal(result.report.claim_strict_compliance, false);
    assert.equal(result.report.topology_fingerprint, topologyFingerprint(ir));
  }
});

test('voltage polarity stays with terminal 1 after reordering the input', () => {
  for (const moved of [false, true]) {
    const ir = clone();
    if (moved) ir.components.push(ir.components.shift());
    const before = structuredClone(ir);
    for (const backend of ['svg', 'schemdraw', 'circuitikz']) {
      const result = renderSchematic(ir, {
        backend,
        preset: 'custom',
        category_overrides: { energy: { system: 'IEC', standard: 'IEC 60617:2026 DB' } },
      });
      const source = componentGroups(result.svg).get('V1');
      const marks = paths(source);
      assert.deepEqual(marks.slice(2, 6), [
        [
          [-20, 0],
          [20, 0],
        ],
        [
          [-37, -11],
          [-27, -11],
        ],
        [
          [-32, -16],
          [-32, -6],
        ],
        source.angle % 180 === 0
          ? [
              [27, -11],
              [37, -11],
            ]
          : [
              [32, -16],
              [32, -6],
            ],
      ]);
      checkPinGroups(result.svg);
      const row = result.report.components.find((c) => c.id === 'V1');
      assert.equal(row.symbol_origin.system, 'IEC');
      assert.equal(row.symbol_origin.standard, 'IEC 60617:2026 DB');
      assert.equal(row.symbol_origin.symbol_identifier, undefined);
      assert.equal(row.symbol_origin.audit, 'pending-per-symbol');
      assert.deepEqual(row.terminals, { 1: 'VIN', 2: 'GND' });
      assert.equal(result.report.topology_fingerprint, topologyFingerprint(ir));
      assert.equal(result.report.source_execution, 'not-executed');
    }
    assert.deepEqual(ir, before);
    assert.equal(exportSpice(ir), exportSpice(before));
  }
});

test('a voltage-source style must not be reported unless it is implemented', () => {
  const ir = clone();
  const before = structuredClone(ir);
  for (const backend of ['svg', 'circuitikz', 'schemdraw']) {
    const options = { backend, preset: 'custom' };
    const base = renderSchematic(ir, options);
    const valid = renderSchematic(ir, {
      ...options,
      component_overrides: { 'energy.dc_voltage_source': { style: 'default' } },
    });
    assert.deepEqual(valid, base);
    for (const overrides of [
      { component_overrides: { 'energy.dc_voltage_source': { style: 'cell' } } },
      { category_overrides: { energy: { style: 'battery' } } },
    ]) {
      assert.throws(() => renderSchematic(ir, { ...options, ...overrides }), {
        code: 'RENDER_UNSUPPORTED',
        message: /V1: unsupported voltage-source symbol style/u,
      });
    }
    assert.throws(
      () =>
        renderSchematic(ir, {
          ...options,
          preset: 'gbt-strict',
          category_overrides: { energy: { style: 'cell' } },
        }),
      {
        code: 'SYMBOL_UNVERIFIED',
      },
    );
  }
  assert.deepEqual(ir, before);
  assert.equal(exportSpice(ir), EXPECTED_SPICE);
});

test('passive style overrides cannot mislabel the family-selected geometry', () => {
  const ir = clone();
  const before = structuredClone(ir);
  const id = 'passive.resistor';
  const byId = (result) => result.report.components.find((row) => row.id === 'R1');
  for (const backend of ['svg', 'circuitikz', 'schemdraw']) {
    for (const [selection, style, opposite] of [
      [{ preset: 'custom' }, 'rectangular', 'zigzag'],
      [
        {
          preset: 'custom',
          category_overrides: { passive: { system: 'IEC', standard: 'IEC 60617:2026 DB' } },
        },
        'rectangular',
        'zigzag',
      ],
      [{ preset: 'ieee-classic' }, 'zigzag', 'rectangular'],
    ]) {
      const options = { backend, ...selection };
      const base = renderSchematic(ir, options);
      const same = renderSchematic(ir, { ...options, component_overrides: { [id]: { style } } });
      assert.equal(same.svg, base.svg);
      assert.equal(same.source, base.source);
      assert.equal(byId(same).symbol_origin.style, style);
      assert.equal(same.report.topology_fingerprint, base.report.topology_fingerprint);
      assert.throws(
        () =>
          renderSchematic(ir, { ...options, component_overrides: { [id]: { style: opposite } } }),
        {
          code: 'RENDER_UNSUPPORTED',
          message: /R1: unsupported passive symbol style/u,
        },
      );
    }
    for (const [part, style] of [
      ['passive.capacitor', 'polarized'],
      ['passive.inductor', 'magnetic-core'],
    ]) {
      assert.throws(
        () =>
          renderSchematic(ir, {
            backend,
            preset: 'custom',
            component_overrides: { [part]: { style } },
          }),
        {
          code: 'RENDER_UNSUPPORTED',
          message: /unsupported passive symbol style/u,
        },
      );
    }
    assert.throws(
      () =>
        renderSchematic(ir, {
          backend,
          preset: 'custom',
          category_overrides: { passive: { style: 'unknown' } },
        }),
      {
        code: 'RENDER_UNSUPPORTED',
        message: /unsupported passive symbol style/u,
      },
    );
    assert.throws(
      () =>
        renderSchematic(ir, {
          backend,
          preset: 'gbt-strict',
          component_overrides: { [id]: { style: 'rectangular' } },
        }),
      {
        code: 'SYMBOL_UNVERIFIED',
      },
    );
  }
  assert.deepEqual(ir, before);
  assert.equal(exportSpice(ir), EXPECTED_SPICE);
});

test('both source formats keep all wire vertices and separate labels at canvas positions', () => {
  const preview = renderSchematic(clone(), { backend: 'svg' }).svg;
  const [left, top] = /viewBox="([^"]+)"/.exec(preview)[1].split(' ').map(Number);
  const expected = wires(preview).map((path) => path.map(([x, y]) => [x - left, y - top]));
  assert.ok(expected.length >= 5);
  for (const backend of ['circuitikz', 'schemdraw']) {
    const { format, source, svg, report } = renderSchematic(clone(), { backend });
    assert.equal(svg, preview);
    assert.equal(format, backend === 'circuitikz' ? 'tex' : 'py');
    assert.equal(report.source_execution, 'not-executed');
    assert.equal(report.claim_strict_compliance, false);
    assert.match(source, /JetBrains Maple Mono/);
    assert.doesNotMatch(
      source,
      /<svg|\\write18|pdflatex|dvisvgm|child_process|subprocess|os\.system|\bexec\(/,
    );
    const drawn =
      format === 'tex'
        ? [...source.matchAll(/^\\path\[draw=ink08796b,fill=none,.*?\] (.*);$/gm)].map(([, body]) =>
            [...body.matchAll(/\(([-.\d]+)bp,([-.\d]+)bp\)/g)].map(([, x, y]) => [
              Number(x) / 0.75,
              -Number(y) / 0.75,
            ]),
          )
        : [...source.matchAll(/^fig\.poly\((\[\[.*?\]\]), .*color="#08796b"/gm)].map(([, body]) =>
            JSON.parse(body).map(([x, y]) => [x, -y]),
          );
    assert.deepEqual(drawn, expected);
    const captions = [
      ...svg.matchAll(/<text\b[^>]* x="([-.\d]+)" y="([-.\d]+)"[^>]*>([^<]+)<\/text>/g),
    ];
    for (const value of [...COMPONENTS.flatMap((c) => [c.id, c.label]), 'VIN', 'GND', 'VOUT']) {
      const entry = captions.find((m) => m[3] === value);
      assert.ok(entry, value);
      const x = Number(entry[1]) - left,
        y = Number(entry[2]) - top;
      const token =
        format === 'tex'
          ? ' at (' + x * 0.75 + 'bp,' + -y * 0.75 + 'bp) {' + value + '};'
          : 'label(' + x + ', ' + y + ', "' + value + '", ';
      assert.ok(source.includes(token), token);
    }
  }
});

for (const backend of ['circuitikz', 'schemdraw']) {
  for (const mode of ['explicit', 'unmarked', 'renamed', 'hidden', 'multiple']) {
    test(`${backend} reference-ground legend respects ${mode} declarations without changing topology`, () => {
      const ir = clone();
      if (mode === 'unmarked') delete ir.nets.GND.spice_ground;
      if (mode === 'multiple') ir.nets.VIN.spice_ground = true;
      if (mode === 'renamed') {
        ir.nets.RETURN = ir.nets.GND;
        ir.nets.GND = ir.nets.VIN;
        delete ir.nets.VIN;
        for (const component of ir.components) {
          for (const [pin, net] of Object.entries(component.terminals)) {
            component.terminals[pin] = net === 'GND' ? 'RETURN' : net === 'VIN' ? 'GND' : net;
          }
        }
        for (const wire of ir.observations.wires) {
          wire.net_labels = wire.net_labels.map((net) =>
            net === 'GND' ? 'RETURN' : net === 'VIN' ? 'GND' : net,
          );
        }
      }
      assert.equal(validateIRLifecycle(ir).valid, true);
      const before = structuredClone(ir),
        fingerprint = topologyFingerprint(ir);
      const result = renderSchematic(ir, {
        backend,
        preset: 'default',
        powerPresentation: {
          diagram_context: 'analog_analysis',
          user_settings: { ground_references: mode === 'hidden' ? 'hide' : 'show' },
        },
      });
      const expected = mode === 'explicit' ? ['GND'] : mode === 'renamed' ? ['RETURN'] : [];
      assert.deepEqual(
        legends(result).map(({ net }) => net),
        expected,
      );
      assert.equal(
        result.source.split(GROUND_LEGEND).length - 1,
        expected.length,
        'no duplicate or malformed ground legend',
      );
      for (const { y } of legends(result)) assert.ok(Number.isFinite(y));
      if (mode === 'multiple')
        assert.ok(
          result.warnings.some(
            (warning) => /multiple|ambiguous/i.test(warning) && /ground|reference/i.test(warning),
          ),
        );
      assert.equal(result.report.source_execution, 'not-executed');
      assert.equal(result.report.electrical_netlist_unchanged, true);
      assert.equal(result.report.topology_fingerprint, fingerprint);
      assert.equal(topologyFingerprint(ir), fingerprint);
      assert.deepEqual(ir, before);
      checkPinGroups(result.svg);
    });
  }
}
