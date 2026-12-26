import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { evaluateLogic } from '../../packages/logic/index.js';
import { checkPackage } from '../../packages/logic-devices/index.js';
import { readYosys } from '../../packages/hdl/read-yosys.js';
import { probe } from '../../docs/evidence/hdl/yosys/probe.mjs';

const mode = process.argv.slice(2);
assert.ok(
  mode.length === 0 || (mode.length === 1 && ['--yosys', '--full'].includes(mode[0])),
  'Usage: node formal/lean/replay.mjs [--yosys|--full]',
);
const script = (name) => fileURLToPath(new URL('../../scripts/' + name, import.meta.url));
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const dir = mkdtempSync(join(tmpdir(), 'lean-adder-'));
const local = (path) => join(dir, path);
function stage(name, data) {
  writeFileSync(local(name), data);
  console.log(name, digest(data));
}
function run(cmd, args, status = 0) {
  const result = spawnSync(cmd, args, {
    cwd: dir,
    env: { ...process.env, LEAN_PATH: dir },
    encoding: 'utf8',
    timeout: 300000,
  });
  if (result.error) throw result.error;
  const log = result.stdout + result.stderr;
  assert.equal(result.status, status, log);
  return log.replaceAll('\r\n', '\n').trim();
}
function clean(name) {
  return "'" + name + "' does not depend on any axioms";
}
function prove(file, goals) {
  const log = run('lean', ['-o', file + '.olean', file + '.lean']);
  assert.equal(log, goals.map(clean).join('\n'));
  console.log(log);
}
function reject(file, expected, unaffected) {
  const log = run('lean', [file + '.lean'], 1);
  const failures = [
    ...log.matchAll(/tactic 'decide' proved that the proposition\n  (.+)\nis false/g),
  ];
  assert.deepEqual(
    failures.map((m) => m[1]),
    expected,
    log,
  );
  if (unaffected) assert.ok(log.includes(clean(unaffected)), log);
  console.log('Rejected as expected', expected);
}
const inputs = ['false true true', 'true false true'];
const source = readFileSync(
  new URL('../../docs/evidence/multistage/adder/input.ir.json', import.meta.url),
);
function mutate(pin, from, to) {
  const ir = JSON.parse(source);
  const pins = ir.components.find((c) => c.id === 'U3').terminals;
  assert.equal(pins[pin], from);
  pins[pin] = to;
  stage('input.ir.json', JSON.stringify(ir));
}

const goalNames = {
  Program: ['parseCorrect'],
  Adder: ['fullAdder', 'unusedGrounded'],
  Extraction: ['extractionExact', 'logicSpec'],
  Readback: ['parsedSpec', 'equivalent', 'readbackSpec'],
};
const allGoals = [
  ...Object.values(goalNames).flat(),
  'Audit.artifacts',
  'Audit.emitted',
  'Audit.rebuiltExact',
  'Audit.roundtripSpec',
];

function verifyHDL(style, fault) {
  const mapping = JSON.parse(readFileSync(local('export/' + style + '.map.json')));
  const file = local('export/' + style + '.v');
  const bytes = readFileSync(file);
  assert.deepEqual(
    bytes,
    readFileSync(new URL('../../docs/evidence/hdl/adder/' + style + '.v', import.meta.url)),
  );
  const cwd = local(style + (fault ? '-mutant' : ''));
  mkdirSync(cwd);
  const staged = join(cwd, 'adder.v');
  if (fault) {
    // Change one input at the mapped COUT driver in the emitted file only.
    const {
      line,
      args: [x, y],
    } = mapping.nodes['U3.A'];
    const lines = bytes.toString().split('\n');
    assert.notEqual(x, y);
    lines[line - 1] = lines[line - 1].replace(y, x);
    writeFileSync(staged, lines.join('\n'));
    assert.notDeepEqual(readFileSync(staged), bytes);
  } else writeFileSync(staged, bytes);

  const failures = fault ? ['011', '101'] : [];
  const sha = digest(readFileSync(staged));
  if (mode[0] === '--full') {
    const report = JSON.parse(
      run(process.execPath, [script('hdl-sim.mjs'), staged], fault ? 1 : 0),
    );
    assert.deepEqual(report, { source: sha, vectors: 8, failures });
    console.log(style, 'Icarus', report);
  }
  const result = probe(cwd, failures);
  assert.equal(result.source, sha);
  console.log(style, 'Yosys', result);
  const json = readFileSync(join(cwd, 'adder.json'));
  assert.equal(digest(json), result.netlist);
  const { logic } = readYosys(JSON.parse(json));
  const differences = [];
  for (let n = 0; n < 8; n++) {
    const A = n >> 2,
      B = (n >> 1) & 1,
      CIN = n & 1;
    const { SUM, COUT } = evaluateLogic(logic, { A, B, CIN });
    if (SUM + 2 * COUT !== A + B + CIN) differences.push('' + A + B + CIN);
  }
  assert.deepEqual(differences, failures);
  console.log(style, 'Logic IR readback', differences);
  stage('netlist.json', json);
  if (!fault) {
    const output = join(cwd, 'reimport');
    run(process.execPath, [script('hdl-import.mjs'), join(cwd, 'adder.json'), output]);
    const project = JSON.parse(readFileSync(join(output, 'rebuilt.schematic.json')));
    const contract = JSON.parse(readFileSync(join(output, 'interface.json')));
    assert.equal(project.format, 'schematic-project/1');
    assert.equal(project.layout.parts.length, 3);
    assert.equal(project.layout.wires.length, 38);
    checkPackage(project.ir, contract);
    stage('rebuilt.json', JSON.stringify(project.ir));
    prove('Readback', goalNames.Readback);
    prove('Audit', allGoals);
    return;
  }
  // Readback.olean is still for the correct netlist. Audit must notice.
  const stale = run('lean', ['Audit.lean'], 1);
  assert.match(stale, /but is expected to have type\n  readback =\n/, stale);
  console.log('Rejected stale readback');
  reject(
    'Readback',
    inputs.map((x) => 'execute readback ' + x + ' = simulate candidate ' + x),
  );
}

function rejectChangedGoal() {
  const original = readFileSync(local('Readback.lean'), 'utf8');
  const tampered = original.replace(
    /theorem parsedSpec[^]*?(?=#print axioms)/,
    'theorem parsedSpec : True := True.intro\n\n',
  );
  assert.notEqual(tampered, original);
  stage('Readback.lean', tampered);
  // Names, successful compilation and the empty axiom list alone all pass.
  prove('Readback', goalNames.Readback);
  const log = run('lean', ['Audit.lean'], 1);
  assert.match(log, /wrong target: parsedSpec/, log);
  console.log('Rejected changed theorem statement');
}

try {
  for (const file of [
    'lean-toolchain',
    'Program.lean',
    'Adder.lean',
    'Readback.lean',
    'Extraction.lean',
    'Audit.lean',
  ]) {
    stage(file, readFileSync(new URL(file, import.meta.url)));
  }
  const version = run('lean', ['--version']);
  assert.match(version, /version 4\.8\.0,/);
  console.log(version);
  stage('input.ir.json', source);
  stage(
    'interface.json',
    readFileSync(new URL('../../docs/evidence/hdl/adder/interface.json', import.meta.url)),
  );
  run(process.execPath, [script('hdl-export.mjs'), 'input.ir.json', 'interface.json', 'export']);
  const logic = readFileSync(local('export/logic.json'));
  stage('logic.json', logic);
  prove('Program', goalNames.Program);
  prove('Adder', goalNames.Adder);
  prove('Extraction', goalNames.Extraction);
  if (mode.length) {
    for (const style of ['assign', 'structural']) {
      verifyHDL(style, false);
      verifyHDL(style, true);
    }
    stage('netlist.json', readFileSync(local('structural/adder.json')));
    rejectChangedGoal();
  }
  // Swap two NAND operands. Truth tables are unchanged, ordered pin identity is not.
  const swapped = JSON.parse(logic);
  swapped.nodes.find((n) => n.id === 'U1.A').args.reverse();
  stage('logic.json', JSON.stringify(swapped));
  reject('Extraction', ['extracted = candidate']);
  stage('logic.json', logic);
  mutate('2', 'NXC', 'NAB');
  reject(
    'Adder',
    inputs.map((x) => 'simulate candidate ' + x + ' = some (spec ' + x + ')'),
    'unusedGrounded',
  );
  mutate('4', 'GND', 'VCC');
  reject('Adder', ['List.drop 9 candidate.fst = [(0, 0), (0, 0), (0, 0)]'], 'fullAdder');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
