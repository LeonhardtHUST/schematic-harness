import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runERC } from '../../packages/core/erc.js';
import { connect, cut, index, logicWires, pins, prepare } from '../../packages/editor/model.js';
import { scene, snapshot } from '../../packages/editor/draw.js';
import { compareSequentialVectors } from '../../packages/equivalence/sequential-vector.js';
import {
  mapSequentialDiagram,
  checkSequentialDiagram,
  readSequentialDiagram,
  sequentialWireHints,
} from '../../packages/hdl/sequential-diagram.js';
import { readSequentialHierarchy } from '../../packages/hdl/sequential-hierarchy.js';
import { readSequential } from '../../packages/hdl/sequential.js';
import { runVectorTrace } from '../../packages/logic/sequential-vector.js';
import { mapRegisters } from '../../packages/logic-devices/registers.js';
import { renderSchematic } from '../../packages/render/index.js';
import { measure } from '../../scripts/measure-routing.mjs';

const source = (name) =>
  readFileSync(new URL('../../docs/evidence/hdl/' + name + '.sv', import.meta.url), 'utf8');
const pipeline = (W) =>
  readSequentialHierarchy(source('composition/pipeline'), { top: 'pipeline', parameters: { W } })
    .ir;
const capture = (W) =>
  readSequential(source('registers/capture'), { vector: true, parameters: { W } }).ir;
const pin = (id, name) => JSON.stringify([id, 'terminals', String(name)]);
const trace = {
  initial: { first__q: '11', second__q: '01' },
  events: [
    { event: 'assert', inputs: { rst_n: 0, data: '11' } },
    ...['10', '01', '11'].map((data) => ({ event: 'edge', inputs: { rst_n: 1, data } })),
  ],
};

test('frozen Lean receipts bind to the compact W2 drawing and the W8 saved project', () => {
  const fromEvidence = (name) =>
    JSON.parse(
      readFileSync(
        new URL('../../docs/evidence/hdl/sequential-diagram/' + name + '.json', import.meta.url),
      ),
    );
  const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
  for (const [ir, name] of [
    [pipeline(2), 'report'],
    [capture(8), 'capture8'],
  ]) {
    const sheet = mapSequentialDiagram(ir, { mode: 'packages' });
    const { layout } = prepare({ ir: sheet });
    const project = { format: 'schematic-project/1', ir: sheet, layout };
    const receipt = fromEvidence(name);
    const compact = name === 'report';
    const encode = (o) => (compact ? JSON.stringify(o) : JSON.stringify(o, null, 2) + '\n');
    assert.equal(receipt.goals.length, 13);
    assert.deepEqual(receipt.axioms, []);
    const modules = [
      'Lowering',
      'sequential/Sequential',
      ...[
        'Lexer',
        'Grammar',
        'Scalar',
        'Equations',
        'Equivalence',
        'Validation',
        'ReadArtifact',
      ].map((file) => 'frontend/' + file),
      ...['SVBits', 'SVGrammar', 'SVTrace', 'ReadSV'].map((file) => 'sv-frontend/' + file),
      'physical/Encoded',
      'physical/PinLogic',
      'sequential-diagram/Diagram',
      'sequential-diagram/Extract',
      'sequential-diagram/ReadDiagram',
      ...(compact
        ? ['sequential-diagram/DiagramProof']
        : ['scaled/ConeIndex', 'sequential-diagram/WideProof']),
      'sequential-diagram/DiagramAudit',
    ];
    const files = ['lean-toolchain', ...modules.map((file) => file + '.lean')];
    assert.deepEqual(
      receipt.hashes,
      Object.fromEntries(
        files.map((file) => [
          basename(file),
          hash(readFileSync(new URL('../../formal/lean/' + file, import.meta.url))),
        ]),
      ),
    );
    assert.deepEqual(receipt.receipts[0].hashes, {
      'sequential.json': hash(encode(ir)),
      'diagram.json': hash(encode(compact ? sheet : project)),
      'hints.json': hash(JSON.stringify(sequentialWireHints(ir))),
    });
    if (compact) {
      assert.equal(receipt.rejected.length, 11);
      assert.deepEqual(fromEvidence('rebuilt.schematic'), project);
      assert.deepEqual(fromEvidence('sequential'), ir);
      const { bits, unused } = checkSequentialDiagram(ir, sheet);
      assert.deepEqual(fromEvidence('register-map'), { bits, unused });
      const svg = new URL(
        '../../docs/evidence/hdl/sequential-diagram/diagram.svg',
        import.meta.url,
      );
      assert.equal(snapshot(project), readFileSync(svg, 'utf8'));
    }
  }
});

for (const mode of ['gates', 'packages']) {
  test(
    mode +
      ': two clocked instances round trip through actual pins, moving, cutting, reconnecting and SVG',
    async () => {
      const ir = pipeline(2);
      const schematic = mapSequentialDiagram(ir, { mode });
      assert.equal(runERC(schematic).valid, true);
      const project = prepare({ ir: schematic });
      const { layout } = project;
      assert.equal(layout.parts.length, mode === 'packages' ? 3 : 6);
      const [a, b] = schematic.components;
      for (const chip of [a, b]) {
        assert.equal(chip.value, 'SN74HC74N');
        assert.equal(chip.terminals[3], 'clk');
        assert.equal(chip.terminals[13], 'rst_n');
        assert.deepEqual(chip.power_unit_connections, { 7: 'GND', 14: 'VCC' });
      }
      assert.equal(a.terminals[5], 'Q1');
      assert.equal(b.terminals[5], 'out_1');
      if (mode === 'packages') {
        const gate = schematic.components[2];
        assert.equal(gate.value, 'SN74HC86N');
        assert.equal(gate.terminals[9], a.terminals[5]);
        assert.equal(gate.terminals[8], b.terminals[2]);
        assert.equal(gate.terminals[10], b.terminals[5]);
      }
      const position = layout.parts[1];
      position.x += 60;
      position.y -= 30;
      position.rotation = 90;
      const target = pin('U2', 2);
      const wire = layout.wires.findIndex((w) => w.a === target || w.b === target);
      assert.notEqual(wire, -1);
      const original = layout.wires[wire];
      cut(project, wire);
      assert.throws(() => checkSequentialDiagram(ir, project.ir));
      connect(project, original.a, original.b, original.bends);
      assert.deepEqual(project.ir.observations.wires, logicWires(project.ir.components));
      const reopened = prepare(JSON.parse(JSON.stringify(project)));
      assert.deepEqual(reopened, project);
      const { readback, bank, bits } = checkSequentialDiagram(ir, reopened.ir);
      assert.deepEqual(readback, ir);
      assert.deepEqual(bank, mapRegisters(ir));
      assert.equal(bits[2].signal, 'second__q[1]');
      assert.equal(bits[2].dNet, b.terminals[2]);
      assert.equal(bits[2].qNet, b.terminals[5]);
      assert.deepEqual(
        runVectorTrace(readback, trace).map((row) => row.outputs.out),
        ['00', '00', '10', '01'],
      );
      const svg = snapshot(reopened);
      assert.match(svg, /SN74HC74N/);
      assert.match(svg, />1\/CLR</);
      assert.match(svg, />2CLK</);
      assert.equal(renderSchematic(reopened.ir, { backend: 'svg', layout }).svg, svg);
      assert.ok(scene(reopened).routes.every((r) => r.length >= 2));
      const terminals = index(reopened);
      for (const { a, b } of reopened.layout.wires)
        assert.equal(terminals.get(a).net, terminals.get(b).net);
      assert.deepEqual(
        checkSequentialDiagram(ir, {
          ...reopened.ir,
          components: reopened.ir.components.toReversed(),
        }).readback,
        ir,
      );
    },
  );

  test(mode + ': all device pins reject an independently refreshed miswire', () => {
    const ir = capture(3);
    const schematic = mapSequentialDiagram(ir, { mode });
    let faults = 0;
    for (const c of schematic.components) {
      for (const { table, name, net } of pins(c)) {
        table[name] = net === 'GND' ? 'VCC' : 'GND';
        schematic.observations.wires = logicWires(schematic.components);
        assert.throws(() => checkSequentialDiagram(ir, schematic), undefined, c.id + '.' + name);
        table[name] = net;
        faults++;
      }
    }
    assert.equal(faults, mode === 'packages' ? 140 : 122);
  });

  test(
    mode + ': the eight-bit bank routes every pad without crossing a body or touching another net',
    async () => {
      const ir = capture(8);
      const schematic = mapSequentialDiagram(ir, { mode });
      const checked = checkSequentialDiagram(ir, schematic);
      assert.equal(checked.bits.length, 17);
      assert.equal(checked.bank.components.length, 9);
      assert.ok(checked.unused.includes('U9.B'));
      assert.deepEqual(checked.readback, ir);
      const report = await measure('.', schematic);
      assert.ok(report.wires > 200);
      assert.equal(report.length, report.uniqueLength);
      for (const key of ['overlaps', 'contacts', 'penetrations', 'ownPenetrations'])
        assert.equal(report[key], 0, key);
    },
  );
}

test('an edited second stage D has a concrete counterexample, while control pins cannot become data', () => {
  const ir = pipeline(2);
  const schematic = mapSequentialDiagram(ir, { mode: 'packages' });
  const [first, second, gates] = schematic.components;
  const check = () => {
    schematic.observations.wires = logicWires(schematic.components);
    return checkSequentialDiagram(ir, schematic);
  };
  second.terminals[2] = first.terminals[2];
  assert.throws(check, /U2\.2/);
  const edited = readSequentialDiagram(ir, schematic).readback;
  const mismatch = compareSequentialVectors(ir, edited, trace);
  assert.equal(mismatch.status, 'FAIL');
  assert.deepEqual(mismatch.differentBits, ['second__q[1]']);
  assert.equal(mismatch.trace.index, 1);
  second.terminals[2] = gates.terminals[8];
  gates.terminals[9] = first.terminals[9];
  assert.throws(check, /U3\.9/);
  assert.equal(
    compareSequentialVectors(ir, readSequentialDiagram(ir, schematic).readback, trace).status,
    'FAIL',
  );
  gates.terminals[9] = first.terminals[5];
  second.terminals[11] = 'rst_n';
  assert.throws(check, /U2\.11/);
  assert.throws(() => readSequentialDiagram(ir, schematic), /U2\.11/);
  second.terminals[11] = 'clk';
  second.terminals[2] = 'clk';
  assert.throws(check, /U2\.2/);
  assert.throws(() => readSequentialDiagram(ir, schematic), /unknown data source/);
  second.terminals[2] = gates.terminals[8];
  gates.terminals[9] = gates.terminals[8];
  assert.throws(check, /U3\.9/);
  assert.throws(() => readSequentialDiagram(ir, schematic), { code: 'COMBINATIONAL_CYCLE' });
});

test('reject malformed roles, extra pins, source confusion and unsafe control modes', () => {
  const ir = pipeline(2);
  for (const change of [
    (s) => {
      s.components[0].package_units.A.D = '3';
    },
    (s) => {
      s.components[0].terminals[14] = 'VCC';
    },
    (s) => {
      s.components[1].power_terminals = { 7: 'GND' };
    },
    (s) => {
      s.components[0].pins_unobserved = ['1'];
    },
    (s) => {
      s.source.sequential_ports.at(-1).net = 'out_1';
    },
    (s) => {
      s.source.kind = 'photo';
    },
    (s) => {
      s.provenance = { reader: {} };
    },
    (s) => {
      s.components[0].value = 'SN74HC00N';
    },
    (s) => {
      s.components[2].package_units.B.Y = '3';
    },
    (s) => {
      s.components[2].terminals[8] = s.components[2].terminals[3];
    },
    (s) => {
      s.observations.wires[0].net_labels = ['VCC'];
    },
  ]) {
    const schematic = mapSequentialDiagram(ir, { mode: 'packages' });
    change(schematic);
    assert.throws(() => checkSequentialDiagram(ir, schematic));
  }
  const invalid = mapSequentialDiagram(ir);
  invalid.components[0].package_units.A.CLK = '2';
  assert.throws(() => renderSchematic(invalid, { backend: 'svg' }), /invalid pin map/);
  assert.throws(() => mapSequentialDiagram(ir, { mode: 'nand' }), /gates or packages/);
  assert.throws(() => mapSequentialDiagram(capture(12)), /100/);
  ir.core.clock.edge = 'negedge';
  assert.throws(() => mapSequentialDiagram(ir), /rising clock/);
  ir.core.clock.edge = 'posedge';
  ir.core.reset.kind = 'sync';
  assert.throws(() => mapSequentialDiagram(ir), /active-low asynchronous/);
});

test('scalar cut supports supply constants, shared Q observers and external names matching generated labels', () => {
  const sv = `module t(input logic clk,rst_n,Q1,D1,NC1,output logic q,y,z,w);
    assign y = q; assign z = Q1; assign w = 1'b1;
    always_ff @(posedge clk or negedge rst_n) begin
      if (!rst_n) q <= 1'b1; else q <= 1'b0;
    end
  endmodule`;
  const ir = readSequential(sv).ir;
  const schematic = mapSequentialDiagram(ir);
  assert.equal(schematic.components.length, 1);
  const c = schematic.components[0];
  assert.equal(c.terminals[2], 'GND');
  assert.equal(c.terminals[4], 'rst_n');
  assert.notEqual(c.terminals[6], 'NC1');
  assert.deepEqual(
    schematic.source.sequential_ports.slice(-4).map((p) => p.net),
    ['q', 'q', 'Q1', 'VCC'],
  );
  assert.deepEqual(checkSequentialDiagram(ir, schematic).readback, ir);
});

test('the CLI reopens a saved drawing, preserves layout, and refuses stale wiring and repeated JSON fields', (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'seq-drawing-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const cli = fileURLToPath(new URL('../../scripts/hdl-sequential-diagram.mjs', import.meta.url));
  const read = (f) => JSON.parse(readFileSync(join(cwd, f), 'utf8'));
  const save = (f, v) => writeFileSync(join(cwd, f), JSON.stringify(v));
  const run = (dir, ...args) =>
    execFileSync(process.execPath, [cli, 'sequential.json', dir, ...args], {
      cwd,
      stdio: 'pipe',
      encoding: 'utf8',
    });
  const ir = readSequential(source('sequential/pipeline')).ir;
  save('sequential.json', ir);
  assert.equal(JSON.parse(run('out', 'packages')).status, 'PASS');
  const project = read('out/rebuilt.schematic.json');
  project.layout.parts[0].x += 24;
  save('edited.json', project);
  run('new', '--from', 'edited.json');
  assert.deepEqual(read('new/rebuilt.schematic.json'), project);
  assert.deepEqual(read('new/readback.json'), ir);
  assert.deepEqual(read('new/registers.json'), mapRegisters(ir));
  assert.equal(readFileSync(join(cwd, 'new/diagram.svg'), 'utf8'), snapshot(project));
  assert.throws(() => run('out'), /EEXIST/);
  project.ir.components[0].terminals[3] = 'GND';
  project.ir.observations.wires = logicWires(project.ir.components);
  save('bad.json', project);
  assert.throws(() => run('bad', '--from', 'bad.json'), /U1\.3/);
  writeFileSync(join(cwd, 'repeated.json'), '{"format":"a","format":"b"}');
  assert.throws(() => run('bad', '--from', 'repeated.json'), /Invalid or oversized JSON/);
});
