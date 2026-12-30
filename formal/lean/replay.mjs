import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

import { parseUniqueJson } from '../../packages/core/json-text.js';
import { evaluateLogic } from '../../packages/logic/index.js';
import { checkPackage } from '../../packages/logic-devices/index.js';
import { readYosys } from '../../packages/hdl/read-yosys.js';
import { probe } from '../../docs/evidence/hdl/yosys/probe.mjs';

const mode = process.argv.slice(2);
const machine = mode.length === 2 && mode[0] === '--full' && mode[1] === '--json';
assert.ok(
  machine || mode.length === 0 || (mode.length === 1 && ['--yosys', '--full'].includes(mode[0])),
  'Usage: node formal/lean/replay.mjs [--yosys|--full [--json]]',
);
const trace = machine ? () => {} : console.log;
const script = (name) => fileURLToPath(new URL('../../scripts/' + name, import.meta.url));
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const binding = (data) => ({ sha256: digest(data), bytes: Buffer.byteLength(data) });
const utf8 = new TextDecoder('utf-8', { fatal: true });
const parse = (bytes) => parseUniqueJson(utf8.decode(bytes));
const local = (path) => join(dir, path);
function stage(name, data) {
  writeFileSync(local(name), data);
  trace(name, digest(data));
}
function run(cmd, args, status = 0) {
  const result = spawnSync(cmd, args, {
    cwd: dir,
    env: { ...process.env, LEAN_PATH: dir },
    timeout: 300000,
  });
  if (result.error) throw result.error;
  const stdout = utf8.decode(result.stdout);
  const stderr = utf8.decode(result.stderr);
  const log = stdout + stderr;
  assert.equal(result.status, status, log);
  if (cmd === process.execPath) {
    assert.equal(stderr, '');
    return stdout;
  }
  return log.replaceAll('\r\n', '\n').trim();
}
function clean(name) {
  return "'" + name + "' does not depend on any axioms";
}
function prove(file, goals) {
  const log = run('lean', ['-o', file + '.olean', file + '.lean']);
  assert.equal(log, goals.map(clean).join('\n'));
  trace(log);
}
function rejectedLean(file, expected) {
  const log = run('lean', [file + '.lean'], 1);
  let count = expected?.length ?? 1;
  // A split by cases can also report the same failed branches as open goals.
  if (expected && log.includes('error: unsolved goals\n')) {
    const open = [...log.matchAll(/^⊢ (.+)$/gm)].map((match) => match[1]);
    assert.deepEqual(open, expected, log);
    count++;
  }
  assert.equal((log.match(/\berror:/g) ?? []).length, count, log);
  return log;
}
function reject(file, expected, unaffected) {
  const log = rejectedLean(file, expected);
  const failures = [
    ...log.matchAll(/error: tactic 'decide' proved that the proposition\n  (.+)\nis false/g),
  ];
  assert.deepEqual(
    failures.map((m) => m[1]),
    expected,
    log,
  );
  if (unaffected) assert.ok(log.split('\n').includes(clean(unaffected)), log);
  trace('Rejected as expected', expected);
}
const failingVectors = ['011', '101'];
const counterexamples = failingVectors.map((bits) => [...bits].map((bit) => bit === '1').join(' '));
const source = readFileSync(
  new URL('../../docs/evidence/multistage/adder/input.ir.json', import.meta.url),
);
function mutate(pin, from, to) {
  const ir = parse(source);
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
  Audit: ['Audit.artifacts', 'Audit.emitted', 'Audit.rebuiltExact', 'Audit.roundtripSpec'],
};
const allGoals = Object.values(goalNames).flat();
const goalModules = Object.fromEntries(
  Object.entries(goalNames).flatMap(([file, goals]) => goals.map((name) => [name, file + '.lean'])),
);
const modules = {};
const versions = {};
const inputs = {};
const outputs = {};
const rejected = [];

function runnerHashes() {
  const hashes = {
    'replay.mjs': digest(readFileSync(new URL(import.meta.url))),
    'probe.mjs': digest(
      readFileSync(new URL('../../docs/evidence/hdl/yosys/probe.mjs', import.meta.url)),
    ),
  };
  for (const file of ['hdl-export.mjs', 'hdl-import.mjs', 'hdl-sim.mjs']) {
    hashes[file] = digest(readFileSync(script(file)));
  }
  return hashes;
}

// Version banners can include absolute compiler paths. Store only the release
// and source revision. The netlist hash still covers the entire creator string.
function readVersions(lean) {
  const match = lean.match(/version (4\.8\.0), [^,]+, commit ([0-9a-f]+),/);
  assert.ok(match, lean);
  versions.lean = match[1] + '+' + match[2];
  const base = process.env.IVERILOG_BASE;
  for (const tool of ['iverilog', 'vvp']) {
    const banner = run(tool, tool === 'iverilog' && base ? ['-B', base, '-V'] : ['-V']);
    const release = banner.match(/^Icarus Verilog (runtime )?version (\d+\.\d+(?:\.\d+)?)\b/);
    assert.ok(release, banner);
    assert.equal(Boolean(release[1]), tool === 'vvp', banner);
    versions[tool] = release[2];
  }
}

function verifyHDL(style, fault) {
  const map = readFileSync(local('export/' + style + '.map.json'));
  const mapping = parse(map);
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

  const failures = fault ? failingVectors : [];
  const hdl = binding(readFileSync(staged));
  if (mode[0] === '--full') {
    const report = parseUniqueJson(
      run(process.execPath, [script('hdl-sim.mjs'), staged], fault ? 1 : 0),
    );
    assert.deepEqual(report, { source: hdl.sha256, vectors: 8, failures });
    trace(style, 'Icarus', report);
  }
  const result = probe(cwd, failures);
  assert.equal(result.source, hdl.sha256);
  trace(style, 'Yosys', result);
  if (machine) {
    const match = result.creator.match(/^Yosys (\d+\.\d+(?:\.\d+)?) \(git sha1 ([0-9a-f]+),/);
    assert.ok(match, result.creator);
    const version = match[1] + '+' + match[2];
    versions.yosys ??= version;
    assert.equal(versions.yosys, version);
  }
  const json = readFileSync(join(cwd, 'adder.json'));
  assert.equal(digest(json), result.netlist);
  const { logic } = readYosys(parse(json));
  const differences = [];
  for (let n = 0; n < 8; n++) {
    const A = n >> 2,
      B = (n >> 1) & 1,
      CIN = n & 1;
    const { SUM, COUT } = evaluateLogic(logic, { A, B, CIN });
    assert.ok([0, 1].includes(SUM) && [0, 1].includes(COUT));
    if (SUM + 2 * COUT !== A + B + CIN) differences.push('' + A + B + CIN);
  }
  assert.deepEqual(differences, failures);
  trace(style, 'Logic IR readback', differences);
  stage('netlist.json', json);
  const evidence = { ...hdl, netlist: binding(json), vectors: 8, failures: differences };
  if (!fault) {
    const output = join(cwd, 'reimport');
    const comparison = run(process.execPath, [
      script('hdl-import.mjs'),
      join(cwd, 'adder.json'),
      output,
    ]);
    assert.deepEqual(parseUniqueJson(comparison), { status: 'PASS', checked: 8 });
    const project = parse(readFileSync(join(output, 'rebuilt.schematic.json')));
    const contract = parse(readFileSync(join(output, 'interface.json')));
    assert.equal(project.format, 'schematic-project/1');
    assert.equal(project.layout.parts.length, 3);
    assert.equal(project.layout.wires.length, 38);
    checkPackage(project.ir, contract);
    const rebuilt = JSON.stringify(project.ir);
    stage('rebuilt.json', rebuilt);
    prove('Readback', goalNames.Readback);
    prove('Audit', allGoals);
    return {
      ...evidence,
      map: binding(map),
      rebuilt: binding(rebuilt),
      goals: allGoals,
      axioms: [],
    };
  }
  // Readback.olean is still for the correct netlist. Audit must notice.
  const stale = rejectedLean('Audit');
  assert.match(stale, /but is expected to have type\n  readback =\n/, stale);
  trace('Rejected stale readback');
  rejected.push({ kind: 'stale-readback', goal: 'Audit.artifacts', file: style + '.v' });
  reject(
    'Readback',
    counterexamples.map((x) => 'execute readback ' + x + ' = simulate candidate ' + x),
  );
  rejected.push({ kind: 'U3.A-carry', goal: 'equivalent', file: style + '.v' });
  return evidence;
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
  const log = rejectedLean('Audit');
  assert.match(log, /error: wrong target: parsedSpec$/m, log);
  trace('Rejected changed theorem statement');
  rejected.push({ kind: 'weakened-statement', goal: 'parsedSpec' });
}

const runners = machine ? runnerHashes() : undefined;
const dir = mkdtempSync(join(tmpdir(), 'lean-adder-'));
try {
  for (const file of [
    'lean-toolchain',
    'Program.lean',
    'Adder.lean',
    'Readback.lean',
    'Extraction.lean',
    'Audit.lean',
  ]) {
    const data = readFileSync(new URL(file, import.meta.url));
    stage(file, data);
    modules[file] = digest(data);
  }
  const version = run('lean', ['--version']);
  assert.match(version, /version 4\.8\.0,/);
  trace(version);
  if (machine) readVersions(version);
  stage('input.ir.json', source);
  const contract = readFileSync(
    new URL('../../docs/evidence/hdl/adder/interface.json', import.meta.url),
  );
  stage('interface.json', contract);
  const exported = run(process.execPath, [
    script('hdl-export.mjs'),
    'input.ir.json',
    'interface.json',
    'export',
  ]);
  assert.equal(exported, '');
  const logic = readFileSync(local('export/logic.json'));
  stage('logic.json', logic);
  if (machine) {
    const extracted = checkPackage(parse(source), parse(contract));
    for (const [file, data] of [
      ['input.ir.json', source],
      ['interface.json', contract],
      ['logic.json', Buffer.from(JSON.stringify(extracted.logic, null, 2) + '\n')],
      ['export/origins.json', Buffer.from(JSON.stringify(extracted.origins, null, 2) + '\n')],
    ]) {
      assert.deepEqual(readFileSync(local(file)), data);
      inputs[basename(file)] = binding(data);
    }
  }
  prove('Program', goalNames.Program);
  prove('Adder', goalNames.Adder);
  prove('Extraction', goalNames.Extraction);
  if (mode.length) {
    for (const style of ['assign', 'structural']) {
      const output = verifyHDL(style, false);
      output.mutant = verifyHDL(style, true);
      outputs[style + '.v'] = output;
    }
    stage('netlist.json', readFileSync(local('structural/adder.json')));
    rejectChangedGoal();
  }
  // Swap two NAND operands. Truth tables are unchanged, ordered pin identity is not.
  const swapped = parse(logic);
  swapped.nodes.find((n) => n.id === 'U1.A').args.reverse();
  stage('logic.json', JSON.stringify(swapped));
  reject('Extraction', ['extracted = candidate']);
  rejected.push({ kind: 'U1.A-input-order', goal: 'extractionExact' });
  stage('logic.json', logic);
  mutate('2', 'NXC', 'NAB');
  reject(
    'Adder',
    counterexamples.map((x) => 'simulate candidate ' + x + ' = some (spec ' + x + ')'),
    'unusedGrounded',
  );
  rejected.push({
    kind: 'U3.2-NAB',
    goal: 'fullAdder',
    failures: failingVectors,
    unaffected: 'unusedGrounded',
  });
  mutate('4', 'GND', 'VCC');
  reject('Adder', ['List.drop 9 candidate.fst = [(0, 0), (0, 0), (0, 0)]'], 'fullAdder');
  rejected.push({ kind: 'U3.4-VCC', goal: 'unusedGrounded', unaffected: 'fullAdder' });
} finally {
  rmSync(dir, { recursive: true, force: true });
}

// Publish only after both exports, all axiom checks and every negative control.
if (machine) {
  assert.deepEqual(runnerHashes(), runners, 'Replay scripts changed during verification');
  const receipt = {
    format: 'hdl-adder-replay/1',
    status: 'PROVED',
    goals: allGoals,
    goalModules,
    axioms: [],
    unproved: [
      'schematic-json-decoding',
      'verilog-frontend',
      'pcb-realization',
      'timing',
      'analog-behavior',
    ],
    versions,
    modules,
    runners,
    inputs,
    exports: outputs,
    rejected,
  };
  console.log(JSON.stringify(receipt, null, 2));
}
