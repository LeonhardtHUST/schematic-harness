// Build the fixed hierarchy from source. Compile only trusted local proofs,
// in a new directory, never executing HDL or loading third-party objects.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseUniqueJson } from '../../../packages/core/json-text.js';
import { compareLogic } from '../../../packages/equivalence/index.js';
import { readHierarchy } from '../../../packages/hdl/read-hierarchy.js';
import { readVector } from '../../../packages/hdl/read-vector.js';
import { checkPackage } from '../../../packages/logic-devices/index.js';

const fixture = new URL('../../../docs/evidence/hdl/hierarchy/nested.v', import.meta.url);
const cli = fileURLToPath(new URL('../../../scripts/hdl-hierarchy.mjs', import.meta.url));
const cwd = mkdtempSync(join(tmpdir(), 'lean-hierarchy-'));
const read = (name) => readFileSync(join(cwd, name), 'utf8');
const write = (name, text) => writeFileSync(join(cwd, name), text);
const sha = (text) => createHash('sha256').update(text).digest('hex');
const passed = { status: 'PASS', checked: 256 };
const names = ['expanded', 'packaged', 'assigned', 'structural'];
const goals = [
  'Nested.lane',
  'Nested.bankCorrect',
  ...names.map((n) => 'Nested.' + n + 'Correct'),
  'AuditNested.binding',
];
const axioms = goals.map((g) => "'" + g + "' does not depend on any axioms").join('\n');
function run(cmd, args, status = 0) {
  const result = spawnSync(cmd, args, {
    cwd,
    env: { ...process.env, LEAN_PATH: cwd },
    encoding: 'utf8',
    timeout: 180000,
  });
  if (result.error) throw result.error;
  const text = (result.stdout + result.stderr).replaceAll('\r\n', '\n').trim();
  assert.equal(result.status, status, text);
  return text;
}
const compile = (mod) => run('lean', ['-o', mod + '.olean', mod + '.lean']);

function build(name, source) {
  write(name + '.v', source);
  const args = [cli, name + '.v', name, 'nested', 'packages', '--param', 'W=3'];
  assert.deepEqual(JSON.parse(run(process.execPath, args)), passed);
  const files = { 'nested.v': source };
  for (const file of [
    'logic.json',
    'origins.json',
    'instances.json',
    'buses.json',
    'interface.json',
    'rebuilt.schematic.json',
    'pins.json',
    'assign.v',
    'structural.v',
    'assign.map.json',
    'structural.map.json',
  ])
    files[file] = read(name + '/' + file);
  const data = (file) => parseUniqueJson(files[file + '.json']);
  const parsed = readHierarchy(source, { top: 'nested', parameters: { W: 3 } });
  for (const key of ['logic', 'instances', 'origins', 'buses'])
    assert.deepEqual(data(key), parsed[key]);
  const diagram = data('rebuilt.schematic');
  assert.equal(diagram.format, 'schematic-project/1');
  const extracted = checkPackage(diagram.ir, data('interface'));
  assert.deepEqual(extracted.origins, data('pins'));
  const chain = {
    expanded: data('logic'),
    packaged: extracted.logic,
    assigned: readVector(files['assign.v']).logic,
    structural: readVector(files['structural.v']).logic,
    files,
  };
  for (const key of names) assert.deepEqual(compareLogic(chain.expanded, chain[key]), passed);
  return chain;
}
function rejectBehavior(chain, expected) {
  write('chain.json', JSON.stringify(chain));
  const log = run('lean', ['Nested.lean'], 1);
  const failures = [...log.matchAll(/but is expected to have type\n  observe (\w+) a b init =/g)];
  assert.deepEqual(
    failures.map((m) => m[1]),
    expected,
    log,
  );
}
function difference(before, after) {
  const result = compareLogic(before, after);
  assert.equal(result.status, 'FAIL');
  assert.deepEqual(result.counterexample.differentOutputs, ['Y_3']);
  return result.counterexample;
}
try {
  const version = run('lean', ['--version']);
  assert.match(version, /version 4\.8\.0,/);
  const hashes = {};
  for (const name of [
    '../Lowering.lean',
    '../GateDecoder.lean',
    'Nested.lean',
    'AuditNested.lean',
  ]) {
    const file = name.split('/').at(-1);
    copyFileSync(new URL(name, import.meta.url), join(cwd, file));
    hashes[file] = sha(read(file));
  }
  compile('Lowering');
  assert.equal(compile('GateDecoder'), '');
  const source = readFileSync(fixture, 'utf8');
  const original = build('ok', source);
  for (const [file, text] of Object.entries(original.files)) hashes[file] = sha(text);
  const bytes = JSON.stringify(original);
  write('chain.json', bytes);
  assert.equal(compile('Nested'), '');
  assert.equal(compile('AuditNested'), axioms);

  // A comment changes the bound source but leaves the normalized gates alone.
  const stale = structuredClone(original);
  stale.files['nested.v'] += '// later revision\n';
  write('chain.json', JSON.stringify(stale));
  assert.match(run('lean', ['AuditNested.lean'], 1), /but is expected to have type\n  frozen =/);

  // A wrong high-lane connection still round-trips. The specification must
  // reject all four candidates independently, even when they agree mutually.
  const swapped = build('swapped', source.replace('.M(B[0]), .X(A[W])', '.M(A[W]), .X(B[0])'));
  const wiring = difference(original.expanded, swapped.expanded);
  rejectBehavior(swapped, names);

  // Alter just the actual continuous-assignment export, then parse it again.
  const bad = structuredClone(original);
  const file = 'ok/assign.v';
  write(file, read(file).replace('A[3] ^ B[0]', 'A[3] ^ B[1]'));
  bad.files['assign.v'] = read(file);
  bad.assigned = readVector(read(file)).logic;
  const output = difference(original.expanded, bad.assigned);
  rejectBehavior(bad, ['assigned']);

  // Compiling a vacuous theorem must not satisfy the independently fixed type.
  write('chain.json', bytes);
  const proof = read('Nested.lean');
  const fake = proof.replace(
    /theorem assignedCorrect[^]*?(?=theorem structuralCorrect)/,
    'theorem assignedCorrect : True := True.intro\n\n',
  );
  assert.notEqual(proof, fake);
  write('Nested.lean', fake);
  assert.equal(compile('Nested'), '');
  assert.match(run('lean', ['AuditNested.lean'], 1), /wrong target: Nested.assignedCorrect/);
  write('Nested.lean', proof);
  assert.equal(compile('Nested'), '');
  assert.equal(compile('AuditNested'), axioms);
  console.log(
    JSON.stringify({ version, goals, axioms: [], rows: 256, wiring, output, hashes }, null, 2),
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
