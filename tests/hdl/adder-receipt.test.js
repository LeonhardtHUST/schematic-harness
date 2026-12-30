import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readEvaluations } from '../../docs/evidence/hdl/yosys/probe.mjs';
import { parseUniqueJson } from '../../packages/core/json-text.js';
import { emitVerilog } from '../../packages/hdl/index.js';
import { checkPackage } from '../../packages/logic-devices/index.js';
import { readSimulation } from '../../scripts/hdl-sim.mjs';

const root = new URL('../../', import.meta.url);
const read = (file) => readFileSync(new URL(file, root));
const adder = (name) => read('docs/evidence/hdl/adder/' + name);
function receipt() {
  const bytes = read('examples/design-exchange/adder/full-adder.receipt.json');
  const record = parseUniqueJson(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  assert.deepEqual(bytes, Buffer.from(json(record)));
  return record;
}
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const binding = (data) => ({ sha256: sha256(data), bytes: Buffer.byteLength(data) });
const json = (data) => JSON.stringify(data, null, 2) + '\n';
const goalModules = {
  parseCorrect: 'Program.lean',
  fullAdder: 'Adder.lean',
  unusedGrounded: 'Adder.lean',
  extractionExact: 'Extraction.lean',
  logicSpec: 'Extraction.lean',
  parsedSpec: 'Readback.lean',
  equivalent: 'Readback.lean',
  readbackSpec: 'Readback.lean',
  'Audit.artifacts': 'Audit.lean',
  'Audit.emitted': 'Audit.lean',
  'Audit.rebuiltExact': 'Audit.lean',
  'Audit.roundtripSpec': 'Audit.lean',
};

test('the archived adder receipt identifies all audited statements, tools and proof boundaries', () => {
  const record = receipt();
  assert.equal(record.format, 'hdl-adder-replay/1');
  assert.equal(record.status, 'PROVED');
  assert.doesNotMatch(JSON.stringify({ ...record, format: null }), /[/\\]/);
  assert.deepEqual(record.goals, Object.keys(goalModules));
  assert.deepEqual(record.goalModules, goalModules);
  assert.deepEqual(record.axioms, []);
  assert.deepEqual(record.unproved, [
    'schematic-json-decoding',
    'verilog-frontend',
    'pcb-realization',
    'timing',
    'analog-behavior',
  ]);
  assert.deepEqual(record.versions, {
    lean: '4.8.0+df668f00e6c0',
    iverilog: '12.0',
    vvp: '12.0',
    yosys: '0.72+fef57373c',
  });
  const modules = {};
  for (const file of new Set(['lean-toolchain', ...Object.values(goalModules)])) {
    modules[file] = sha256(read('formal/lean/' + file));
  }
  assert.deepEqual(record.modules, modules);
  assert.deepEqual(record.runners, {
    'replay.mjs': sha256(read('formal/lean/replay.mjs')),
    'probe.mjs': sha256(read('docs/evidence/hdl/yosys/probe.mjs')),
    'hdl-export.mjs': sha256(read('scripts/hdl-export.mjs')),
    'hdl-import.mjs': sha256(read('scripts/hdl-import.mjs')),
    'hdl-sim.mjs': sha256(read('scripts/hdl-sim.mjs')),
  });
});

test('input, extraction, emitted bytes and rebuilt graph agree with the archived adder receipt', () => {
  const record = receipt();
  const original = read('docs/evidence/multistage/adder/input.ir.json');
  const contract = adder('interface.json');
  const { logic, origins } = checkPackage(JSON.parse(original), JSON.parse(contract));
  assert.deepEqual(record.inputs, {
    'input.ir.json': binding(original),
    'interface.json': binding(contract),
    'logic.json': binding(json(logic)),
    'origins.json': binding(json(origins)),
  });
  const rebuilt = JSON.stringify(JSON.parse(adder('rebuilt.schematic.json')).ir);
  assert.deepEqual(Object.keys(record.exports), ['assign.v', 'structural.v']);
  assert.deepEqual(record.exports['assign.v'].netlist, binding(adder('assign.yosys.json')));
  assert.equal(
    record.exports['structural.v'].netlist.sha256,
    '59c15644b381759058125a5105af6394d0b1237d4f9ba5aa818fb7f32f0401ec',
  );
  const netlists = new Set();
  for (const style of ['assign', 'structural']) {
    const { source, ...map } = emitVerilog(logic, { style });
    const file = style + '.v';
    assert.deepEqual(Buffer.from(source), adder(file));
    const { netlist, mutant, ...proof } = record.exports[file];
    assert.deepEqual(proof, {
      ...binding(source),
      map: binding(json(map)),
      rebuilt: binding(rebuilt),
      vectors: 8,
      failures: [],
      goals: Object.keys(goalModules),
      axioms: [],
    });
    const changed =
      style === 'assign'
        ? source.replace('U1_A & U2_A', 'U1_A & U1_A')
        : source.replace('U3_A, U1_A, U2_A', 'U3_A, U1_A, U1_A');
    assert.notEqual(source, changed);
    const { netlist: changedNetlist, ...control } = mutant;
    assert.deepEqual(control, {
      ...binding(changed),
      vectors: 8,
      failures: ['011', '101'],
    });
    for (const witness of [netlist, changedNetlist]) {
      assert.match(witness.sha256, /^[a-f0-9]{64}$/);
      assert.ok(Number.isSafeInteger(witness.bytes) && witness.bytes > 0);
      netlists.add(witness.sha256);
    }
  }
  assert.equal(netlists.size, 4);
});

test('the adder receipt distinguishes stale objects, changed goals and faulty pins', () => {
  assert.deepEqual(receipt().rejected, [
    { kind: 'stale-readback', goal: 'Audit.artifacts', file: 'assign.v' },
    { kind: 'U3.A-carry', goal: 'equivalent', file: 'assign.v' },
    { kind: 'stale-readback', goal: 'Audit.artifacts', file: 'structural.v' },
    { kind: 'U3.A-carry', goal: 'equivalent', file: 'structural.v' },
    { kind: 'weakened-statement', goal: 'parsedSpec' },
    { kind: 'U1.A-input-order', goal: 'extractionExact' },
    { kind: 'U3.2-NAB', goal: 'fullAdder', failures: ['011', '101'], unaffected: 'unusedGrounded' },
    { kind: 'U3.4-VCC', goal: 'unusedGrounded', unaffected: 'fullAdder' },
  ]);
});

test('partial modes and failed tool launches cannot issue an adder receipt', () => {
  const replay = fileURLToPath(new URL('formal/lean/replay.mjs', root));
  for (const args of [['--json'], ['--yosys', '--json'], ['--full', '--json']]) {
    const result = spawnSync(process.execPath, [replay, ...args], {
      encoding: 'utf8',
      env: { ...process.env, PATH: '' },
      timeout: 10_000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, args[0] === '--full' ? /lean ENOENT/ : /Usage: node formal/);
  }
});

test('unknown or incomplete tool observations cannot stand in for the two expected carry errors', () => {
  const outputs = ['00', '10', '10', '01', '10', '01', '01', '11'];
  const broken = outputs.with(3, '00').with(5, '00');
  const simulation = (rows) =>
    rows.map((out, i) => i.toString(2).padStart(3, '0') + ' ' + out).join('\r\n') + '\r\n';
  const evaluations = (rows) =>
    rows
      .map(([s, c]) => "Eval result: \\SUM = 1'" + s + ".\nEval result: \\COUT = 1'" + c + '.\n')
      .join('');
  assert.deepEqual(readSimulation(simulation(outputs)), { vectors: 8, failures: [] });
  assert.deepEqual(readEvaluations(evaluations(outputs)), []);
  assert.deepEqual(readSimulation(simulation(broken)), { vectors: 8, failures: ['011', '101'] });
  assert.deepEqual(readEvaluations(evaluations(broken)), ['011', '101']);
  for (const rows of [
    broken.with(3, '0x'),
    broken.with(5, 'z0'),
    broken.slice(1),
    [...broken, 'xx'],
  ]) {
    assert.throws(() => readSimulation(simulation(rows)));
    assert.throws(() => readEvaluations(evaluations(rows)));
  }
  assert.throws(() => readSimulation(simulation(broken).replace('011 00', '010 00')));
  assert.throws(() => readSimulation(simulation(broken).replace('011 00', '011 0')));
  assert.throws(() => readEvaluations(evaluations(broken).replace('\\SUM', 'SUM')));
  assert.throws(() => readEvaluations(evaluations(broken).replace('\\COUT', '\\SUM')));
});
