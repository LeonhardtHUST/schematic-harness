import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { parseUniqueJson } from '../../../packages/core/json-text.js';
import { buildCertificate, replayCertificate } from '../../../packages/equivalence/certificate.js';
import { evaluateLogic } from '../../../packages/logic/index.js';
import { example } from '../../../docs/evidence/hdl/certificate/examples.mjs';

const [, , flag, directory] = process.argv;
const single = flag === '--check';
assert.ok(
  single ? process.argv.length === 4 : process.argv.length === 2,
  'Usage: node formal/lean/certificate/replay.mjs [--check DIRECTORY]',
);
const goals = [
  'Cover.gateSound',
  'Cover.propagateSound',
  'Cover.observedSound',
  'Cover.sound',
  'VerifyCover.checked',
  'VerifyCover.equivalent',
  'AuditCover.binding',
];
const sources = {};
const cwd = mkdtempSync(join(tmpdir(), 'lean-cover-'));
const save = (name, text) => writeFileSync(join(cwd, name), text);
const digest = (text) => createHash('sha256').update(text).digest('hex');
const json = (data) => JSON.stringify(data, null, 2) + '\n';
function load(path) {
  const info = lstatSync(path);
  const limit = 16 * 1024 * 1024;
  assert.ok(info.isFile() && info.size <= limit, 'expected regular file within size limit');
  const bytes = readFileSync(path);
  assert.ok(bytes.length <= limit);
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
}
function run(args, status = 0) {
  const r = spawnSync('lean', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, LEAN_PATH: cwd },
    timeout: 180000,
    killSignal: 'SIGKILL',
  });
  if (r.error) throw r.error;
  const log = (r.stdout + r.stderr).replaceAll('\r\n', '\n').trim();
  assert.equal(r.status, status, log);
  return log;
}
function prove(module, expected = []) {
  const log = run(['-o', module + '.olean', module + '.lean']);
  assert.equal(
    log,
    expected.map((name) => "'" + name + "' does not depend on any axioms").join('\n'),
  );
}

// Default mode reconstructs byte-identical CLI archives from the two pinned
// examples. --check reads four regular data files only, never local proof code.
function archive(kind) {
  if (single) return (name) => load(join(resolve(directory), name));
  const { left, right } = example(kind);
  const generated = buildCertificate(left, right);
  assert.equal(generated.status, 'PASS');
  const result = load(
    new URL('../../../docs/evidence/hdl/certificate/' + kind + '.json', import.meta.url),
  );
  const files = {
    'left.logic.json': json(left),
    'right.logic.json': json(right),
    'certificate.json': json(generated.certificate),
    'result.json': result,
  };
  return (name) => files[name];
}

function check(kind) {
  const read = archive(kind);
  const hashes = {};
  function data(name) {
    const bytes = read(name);
    const graph = parseUniqueJson(bytes);
    assert.equal(json(graph), bytes, 'expected CLI serialization');
    hashes[name] = digest(bytes);
    save(name, bytes);
    return graph;
  }
  const left = data('left.logic.json'),
    right = data('right.logic.json'),
    proof = data('certificate.json');
  const checked = replayCertificate(left, right, proof);
  assert.equal(checked.status, 'PASS', checked.reason);
  const result = parseUniqueJson(read('result.json'));
  const { format, inputs, outputs } = proof;
  const certificate = { format, leaves: checked.leaves, depth: checked.depth, hashes };
  if (result.method === 'yosys-sat') {
    assert.deepEqual(result, {
      status: 'PASS',
      method: 'yosys-sat',
      checked: 0,
      inputs,
      outputs,
      certificate,
    });
  } else {
    assert.ok(inputs.length <= 16);
    assert.deepEqual(result, { status: 'PASS', checked: 2 ** inputs.length, certificate });
  }
  prove('VerifyCover');
  prove('AuditCover', goals);
  return {
    inputs: inputs.length,
    outputs,
    gates: [left.nodes.length, right.nodes.length],
    ...certificate,
  };
}

function negatives() {
  const { left, right } = example('changed');
  const proof = parseUniqueJson(load(join(cwd, 'certificate.json')));
  const reject = () => assert.match(run(['VerifyCover.lean'], 1), /decide.*(false|failed)/s);
  const audit = load(join(cwd, 'AuditCover.lean'));
  save('Wrong.lean', audit.replace('``equivalent,``behaviorGoal', '``equivalent,``actualGoal'));
  assert.match(run(['Wrong.lean'], 1), /wrong target: VerifyCover.equivalent/);
  // Stale .olean files must fail the binding audit even on whitespace drift.
  save('left.logic.json', json(left) + ' ');
  assert.match(run(['AuditCover.lean'], 1), /rfl|type mismatch/);
  save('left.logic.json', json(left));
  save('certificate.json', json({ ...proof, tree: [0] }));
  reject();
  save('certificate.json', json(proof));
  save('right.logic.json', json(right));
  assert.equal(replayCertificate(left, right, proof).status, 'UNKNOWN');
  assert.equal(buildCertificate(left, right).reason, 'CERTIFICATE_CONTRADICTION');
  reject();
  const inputs = Object.fromEntries(proof.inputs.map((k) => [k, k === 'x13' ? 1 : 0]));
  const a = evaluateLogic(left, inputs),
    b = evaluateLogic(right, inputs);
  assert.deepEqual(
    [a, b],
    [
      { Y: 0, copy: 0 },
      { Y: 1, copy: 0 },
    ],
  );
  return {
    wrongTarget: 'rejected',
    staleBinding: 'rejected',
    unknownLeaf: 'rejected',
    changedGate: { inputs, left: a, right: b },
  };
}

try {
  const version = run(['--version']);
  assert.match(version, /version 4\.8\.0,/);
  for (const path of ['../Lowering', '../GateDecoder', 'Cover', 'VerifyCover', 'AuditCover']) {
    const name = basename(path) + '.lean';
    const text = load(new URL(path + '.lean', import.meta.url));
    sources[name] = digest(text);
    save(name, text);
  }
  prove('Lowering', ['Lowering.fourNand', 'Lowering.expandCorrect', 'Lowering.lowerCorrect']);
  prove('GateDecoder');
  prove('Cover');
  const report = { version, goals, axioms: [], sources };
  if (single) report.claim = check();
  else {
    report.balanced = check('balanced');
    report.permuted = check('permuted');
    report.negatives = negatives();
  }
  console.log(JSON.stringify(report, null, 2));
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
