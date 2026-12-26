import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { prepare } from '../../packages/editor/model.js';
import { snapshot } from '../../packages/editor/draw.js';
import { readVerilog } from '../../packages/hdl/read-verilog.js';
import { evaluateLogic } from '../../packages/logic/index.js';
import { checkPackage } from '../../packages/logic-devices/index.js';
import { mapLogic } from '../../packages/logic-devices/map-logic.js';
import { renderSchematic } from '../../packages/render/index.js';
import { measure } from '../../scripts/measure-routing.mjs';

function example(name) {
  const file = new URL(`../../docs/evidence/hdl/examples/${name}.v`, import.meta.url);
  return readVerilog(readFileSync(file, 'utf8')).logic;
}

function renderAll(ir) {
  const project = prepare({ ir });
  const svg = snapshot(project);
  for (const backend of ['svg', 'schemdraw', 'circuitikz']) {
    const result = renderSchematic(ir, { backend, layout: project.layout });
    assert.equal(result.svg, svg);
    assert.equal(result.report.source_execution, 'not-executed');
    assert.equal(result.report.claim_strict_compliance, false);
    if (backend === 'schemdraw') assert.match(result.source, /fig\.poly\(/);
    if (backend === 'circuitikz') assert.match(result.source, /\\begin\{circuitikz\}/);
    for (const chip of ir.components) {
      const row = result.report.components.find(({ id }) => id === chip.id);
      assert.deepEqual(row.terminals, chip.terminals);
      assert.deepEqual(row.package_units, chip.package_units);
      assert.equal(row.logic_shape, chip.package_units ? undefined : 'distinctive-shape');
      if (backend !== 'svg') assert.ok(result.source.includes(chip.id));
    }
  }
  return svg;
}

async function checkRoutes(ir) {
  const report = await measure('.', ir);
  assert.ok(report.wires > 0);
  assert.equal(report.uniqueLength, report.length);
  for (const key of ['overlaps', 'contacts', 'penetrations', 'ownPenetrations'])
    assert.equal(report[key], 0, key);
}

for (const mode of ['gates', 'packages']) {
  test(`${mode}: deterministic six-operation mapping, fanout and three drawing outputs`, () => {
    const graph = example('mixed');
    const before = structuredClone(graph);
    const result = mapLogic(graph, { mode });
    assert.deepEqual(graph, before);
    graph.ports.reverse();
    graph.nodes.reverse();
    assert.deepEqual(mapLogic(graph, { mode }), result);
    const { ir, contract } = result;
    const svg = renderAll(ir);
    const { logic, origins } = checkPackage(ir, contract);
    assert.equal(ir.components.length, 6);
    assert.equal(contract.unused.length, mode === 'packages' ? 20 : 0);
    assert.deepEqual(
      Object.values(ir.source.logic_units).flat().sort(),
      graph.nodes.map((n) => n.id).sort(),
    );
    if (mode === 'packages') {
      assert.deepEqual(ir.components.map((c) => c.value).sort(), [
        'SN74HC00N',
        'SN74HC02N',
        'SN74HC04N',
        'SN74HC08N',
        'SN74HC32N',
        'SN74HC86N',
      ]);
      assert.doesNotMatch(svg, /data-logic-shape/);
      assert.equal(svg.match(/data-pin=/g).length, 84);
      const spareNets = new Set();
      for (const id of contract.unused) {
        assert.ok(origins[id].inputNets.every((net) => net === 'GND'));
        assert.deepEqual(ir.source.logic_units[id], []);
        spareNets.add(origins[id].net);
      }
      assert.equal(spareNets.size, contract.unused.length);
    } else {
      assert.equal(svg.match(/data-logic-shape=/g).length, 6);
      assert.equal(svg.match(/<circle[^>]* r="6"/g).length, 3);
      assert.equal(svg.match(/data-pin=/g).length, 17);
      assert.ok(!ir.nets.GND && !ir.nets.VCC);
    }
    for (let n = 0; n < 8; n++) {
      const A = n & 1,
        B = (n >> 1) & 1,
        C = n >> 2;
      const r = (1 - (A & B)) ^ (1 - (B | C));
      assert.deepEqual(evaluateLogic(logic, { A, B, C }), { Y: r & (1 - C), Z: r | A });
    }
  });

  for (const name of ['mixed', 'half', 'mux', 'add4', 'decode3'])
    test(`${mode}: route ${name} without shorts or body intersections`, async () => {
      const { ir } = mapLogic(example(name), { mode });
      await checkRoutes(ir);
    });

  test(`${mode}: reserved generated names, supply operands and output fanout`, async () => {
    const { logic } = readVerilog(
      "module t(input G1,B, output G2,N1,NC1); assign G2=G1&B; assign N1=G2 | 1'b0; assign NC1=N1 ^ 1'b1; endmodule",
    );
    const { ir, contract } = mapLogic(logic, { mode });
    await checkRoutes(ir);
    assert.equal(ir.components[0].id, mode === 'gates' ? 'G3' : 'U1');
    const rebuilt = checkPackage(ir, contract).logic;
    assert.deepEqual(evaluateLogic(rebuilt, { G1: 1, B: 1 }), { G2: 1, N1: 1, NC1: 0 });
    assert.deepEqual(evaluateLogic(rebuilt, { G1: 0, B: 1 }), { G2: 0, N1: 0, NC1: 1 });
  });

  test(`${mode}: several logical outputs share one physical pad, also driving a next gate`, async () => {
    const { logic } = readVerilog(
      'module taps(input A,B,output Z,N1,TAP,Y); wire n; and (n,A,B); assign Z=n; assign Y=Z; assign N1=Y; not (TAP,Y); endmodule',
    );
    const mapped = mapLogic(logic, { mode });
    const { ir, contract } = mapped;
    assert.deepEqual(contract.outputs, ['N1', 'TAP', 'Y', 'Z']);
    assert.deepEqual(contract.outputAliases, { Y: 'N1', Z: 'N1' });
    logic.ports.reverse();
    assert.deepEqual(mapLogic(logic, { mode }), mapped);
    assert.equal(ir.components.length, 2);
    assert.ok(!Object.hasOwn(ir.nets, 'Y') && !Object.hasOwn(ir.nets, 'Z'));
    const [wire] = ir.observations.wires.filter((w) => w.net_labels.includes('N1'));
    assert.deepEqual(wire.pins.sort(), mode === 'packages' ? ['U1.3', 'U2.1'] : ['G1.Y', 'G2.A']);
    const rebuilt = checkPackage(ir, contract).logic;
    for (const A of [0, 1])
      for (const B of [0, 1]) {
        const N1 = A & B;
        assert.deepEqual(evaluateLogic(rebuilt, { A, B }), { N1, TAP: 1 - N1, Y: N1, Z: N1 });
      }
    await checkRoutes(ir);
    renderAll(ir);
  });

  test(`${mode}: aliases cannot hide a real net, refer to inputs or form another alias`, () => {
    const { ir, contract } = mapLogic(example('half'), { mode });
    assert.ok(!Object.hasOwn(contract, 'outputAliases'));
    const outputs = [...contract.outputs, 'TAP'];
    const check = (outputAliases) => checkPackage(ir, { ...contract, outputs, outputAliases });
    assert.equal(
      check({ TAP: 'SUM' }).logic.ports.at(-1).source,
      checkPackage(ir, contract).logic.ports.find((p) => p.name === 'SUM').source,
    );
    for (const aliases of [
      null,
      [],
      'SUM',
      { TAP: 1 },
      { TAP: 'SUM', UNKNOWN: 'SUM' },
      { TAP: 'GND' },
      { TAP: 'VCC' },
      { TAP: 'A' },
      { TAP: 'UNKNOWN' },
      { TAP: 'TAP' },
      { TAP: 'SUM', COUT: 'SUM' },
      { TAP: 'SUM', A: 'SUM' },
      JSON.parse('{"__proto__":"SUM"}'),
    ])
      assert.throws(() => check(aliases));
    for (const next of ['TAP', 'SUM']) {
      assert.throws(
        () =>
          checkPackage(ir, {
            ...contract,
            outputs: [...outputs, 'ALSO'],
            outputAliases: { TAP: 'ALSO', ALSO: next },
          }),
        /output alias/,
      );
    }
    assert.throws(() => checkPackage(ir, { ...contract, outputs }), /undeclared/);
    const driver = check({ TAP: 'SUM' }).logic.ports.at(-1).source;
    assert.throws(
      () =>
        checkPackage(ir, {
          ...contract,
          outputs,
          outputAliases: { TAP: 'SUM' },
          unused: [...contract.unused, driver],
        }),
      /unused output drives SUM/,
    );
    const stale = structuredClone(ir);
    stale.nets.TAP = { origin: 'generated' };
    assert.throws(() =>
      checkPackage(stale, { ...contract, outputs, outputAliases: { TAP: 'SUM' } }),
    );
  });

  test(`${mode}: reject unconnected logic, input passthrough and external rail names`, () => {
    const rejected = [
      [(g) => g.ports.push({ name: 'unused', direction: 'input', width: 1 }), /unused input/],
      [
        (g) => g.ports.push({ name: 'alias', direction: 'output', width: 1, source: 'A' }),
        /output alias/,
      ],
      [
        (g) => {
          g.nodes.push({ id: 'rail', op: 'one', args: [] });
          g.ports.push({ name: 'alias', direction: 'output', width: 1, source: 'rail' });
        },
        /constant output/,
      ],
      [(g) => g.nodes.push({ id: 'dead', op: 'not', args: ['A'] }), /grounded spare/],
      [
        (g) => {
          g.ports.find((p) => p.direction === 'output').name = 'VCC';
        },
        /unsupported port/,
      ],
    ];
    for (const [edit, error] of rejected) {
      const graph = example('half');
      edit(graph);
      assert.throws(() => mapLogic(graph, { mode }), error);
    }
    assert.throws(() => mapLogic(example('half'), { mode: 'unknown' }), /mapping mode/);
  });
}

test('a physical pair of chips can drive a conceptual inverter in all drawing outputs', async () => {
  const { ir, contract } = mapLogic(example('half'), { mode: 'packages' });
  ir.components.push({
    id: 'G1',
    type: 'logic_basic.not',
    device_class: 'logic_gate',
    terminals: { A: 'SUM', Y: 'INV' },
  });
  ir.nets.INV = { origin: 'generated' };
  ir.observations.wires.find((w) => w.net_labels.includes('SUM')).pins.push('G1.A');
  ir.observations.wires.push({ id: 'winv', pins: ['G1.Y'], net_labels: ['INV'] });
  contract.outputs.push('INV');
  const { logic } = checkPackage(ir, contract);
  assert.deepEqual(evaluateLogic(logic, { A: 1, B: 0 }), { SUM: 1, COUT: 0, INV: 0 });
  await checkRoutes(ir);
  assert.equal(renderAll(ir).match(/data-logic-shape=/g).length, 1);
});

test('conceptual symbols reject power pins, package metadata and missing named inputs', () => {
  for (const edit of [
    (c) => {
      c.power_unit_connections = { 7: 'GND', 14: 'VCC' };
    },
    (c) => {
      c.value = 'SN74HC08N';
    },
    (c) => {
      delete c.terminals.A;
    },
  ]) {
    const { ir, contract } = mapLogic(example('mixed'), { mode: 'gates' });
    edit(ir.components[0]);
    assert.throws(() => checkPackage(ir, contract));
    assert.throws(() => renderSchematic(ir));
  }
});
