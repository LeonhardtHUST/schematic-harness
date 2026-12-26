// Only load Lean sources from this checkout. Inputs and generated artifacts are data.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseUniqueJson } from '../../../packages/core/json-text.js';
import { compareLogic } from '../../../packages/equivalence/index.js';
import { emitVerilog } from '../../../packages/hdl/index.js';
import { readVerilog } from '../../../packages/hdl/read-verilog.js';
import { topologicalNodes, validateLogicIR } from '../../../packages/logic/index.js';

const [, , mode, file, folder] = process.argv;
const single = mode === '--check';
assert.ok(
  single
    ? process.argv.length === 5
    : process.argv.length === 2 || (mode === '--print' && process.argv.length === 3),
  'Usage: node formal/lean/fusion/replay.mjs [--print | --check FILE.v DIRECTORY]',
);
const evidence = new URL('../../../docs/evidence/hdl/fusion/', import.meta.url);
const dir = mkdtempSync(join(tmpdir(), 'lean-fusion-'));
const local = (name) => join(dir, name);
const files = {};
const rules = [
  'Fusion.localStep',
  'Fusion.noPropagation',
  'Fusion.preserves',
  'VerifyFusion.admissible',
  'VerifyFusion.matchesRule',
  'VerifyFusion.equivalent',
  'AuditFusion.binding',
];
const functions = ['Interlock.interfaceOrder', 'Interlock.functional'];

function read(path, name) {
  const info = lstatSync(path);
  assert.ok(info.isFile() && info.size <= 8 * 1024 * 1024, 'expected regular file up to 8 MiB');
  const bytes = readFileSync(path);
  files[name] = createHash('sha256').update(bytes).digest('hex');
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
}
function run(command, args, status = 0) {
  const r = spawnSync(command, args, {
    env: { ...process.env, LEAN_PATH: dir },
    cwd: dir,
    timeout: 180000,
    encoding: 'utf8',
  });
  if (r.error) throw r.error;
  const log = (r.stdout + r.stderr).replaceAll('\r\n', '\n').trim();
  assert.equal(r.status, status, log);
  return log;
}
function prove(name, goals = []) {
  const log = run('lean', ['-o', name + '.olean', name + '.lean']);
  assert.equal(log, goals.map((g) => "'" + g + "' does not depend on any axioms").join('\n'));
}
function reject(name, expected) {
  const log = run('lean', [name + '.lean'], 1);
  assert.ok(log.includes(expected), log);
}

function load() {
  const path = single ? resolve(file) : fileURLToPath(new URL('interlock.v', evidence));
  const input = read(path, 'input.v');
  const out = single ? resolve(folder) : local('out');
  if (!single) {
    const cli = fileURLToPath(new URL('../../../scripts/hdl-fuse.mjs', import.meta.url));
    run(process.execPath, [cli, path, out]);
  }
  const data = (name) => read(join(out, name), name);
  const text = data('fusion.json');
  const parsed = readVerilog(input.replace(/^\uFEFF/, '')).logic;
  const bundle = parseUniqueJson(text);
  const { source, target, witness } = bundle;
  assert.deepEqual(bundle, {
    source,
    target,
    witness: witness.map(({ removed, kept }) => ({ removed, kept })),
  });
  // The scheduler may delay a single-use AND. Compare every port, node and operand.
  assert.deepEqual({ ...source, nodes: topologicalNodes(source) }, parsed);
  assert.deepEqual(validateLogicIR(target), parseUniqueJson(data('logic.json')));
  const expected = {
    status: 'PASS',
    checked: 2 ** parsed.ports.filter((p) => p.direction === 'input').length,
  };
  assert.deepEqual(compareLogic(parsed, target), expected);
  assert.deepEqual(parseUniqueJson(data('comparison.json')), expected);
  const hdl = data('structural.v');
  assert.equal(emitVerilog(target, { style: 'structural' }).source, hdl);
  assert.deepEqual(compareLogic(parsed, readVerilog(hdl).logic), expected);
  writeFileSync(local('fusion.json'), text);
  return bundle;
}

function negatives(bundle) {
  const mutate = (value) => writeFileSync(local('fusion.json'), JSON.stringify(value));
  const shared = structuredClone(bundle);
  shared.witness.splice(1, 0, { removed: 'bc', kept: 'n_bc' });
  mutate(shared);
  reject('VerifyFusion', 'safe roots blocks = true\nis false');

  const tap = structuredClone(bundle);
  tap.witness.push({ removed: 'ac', kept: 'n_ac' });
  mutate(tap);
  reject('VerifyFusion', 'safe roots blocks = true\nis false');

  const broken = structuredClone(bundle);
  broken.target.nodes[0].args[0] = 'C';
  const diff = compareLogic(broken.source, broken.target);
  assert.equal(diff.status, 'FAIL');
  assert.deepEqual(diff.counterexample.differentOutputs, ['Z']);
  mutate(broken);
  reject('VerifyFusion', 'target blocks = after ∧ witness blocks = pairs\nis false');

  // Swapping the same two outputs on both sides preserves equivalence.
  // Only binding to the old data and an independent spec can detect this.
  const swapped = structuredClone(bundle);
  for (const graph of [swapped.source, swapped.target]) {
    const [tap, inv] = graph.ports.slice(5, 7);
    [tap.source, inv.source] = [inv.source, tap.source];
  }
  mutate(swapped);
  reject('AuditFusion', 'but is expected to have type\n  frozen =');
  prove('VerifyFusion');
  prove('AuditFusion', rules);
  reject('Interlock', 'observed before false false false = specification false false false');

  const original = readFileSync(local('VerifyFusion.lean'), 'utf8');
  const fake = original.replace(
    /theorem equivalent[^]*?(?=end VerifyFusion)/,
    'theorem equivalent : True := True.intro\n\n',
  );
  assert.notEqual(fake, original);
  writeFileSync(local('VerifyFusion.lean'), fake);
  prove('VerifyFusion');
  reject('AuditFusion', 'wrong target: VerifyFusion.equivalent');
  return diff.counterexample;
}

try {
  const bundle = load();
  for (const src of [
    '../Lowering.lean',
    '../GateDecoder.lean',
    'Fusion.lean',
    'VerifyFusion.lean',
    'AuditFusion.lean',
    ...(single ? [] : ['Interlock.lean', 'AuditInterlock.lean']),
  ]) {
    const name = basename(src);
    writeFileSync(local(name), read(new URL(src, import.meta.url), name));
  }
  const version = run('lean', ['--version']);
  assert.match(version, /version 4\.8\.0,/);
  prove('Lowering', ['Lowering.fourNand', 'Lowering.expandCorrect', 'Lowering.lowerCorrect']);
  prove('GateDecoder');
  prove('Fusion');
  prove('VerifyFusion');
  prove('AuditFusion', rules);
  const report = { version, goals: rules, axioms: [], files };
  if (!single) {
    assert.equal(bundle.witness.length, 2);
    prove('Interlock');
    prove('AuditInterlock', functions);
    report.goals = [...rules, ...functions];
    report.counterexample = negatives(bundle);
  }
  if (single || mode === '--print') console.log(JSON.stringify(report, null, 2));
  else {
    assert.deepEqual(
      report,
      parseUniqueJson(readFileSync(new URL('report.json', evidence), 'utf8')),
    );
    console.log('PASS', report.goals, report.counterexample);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
