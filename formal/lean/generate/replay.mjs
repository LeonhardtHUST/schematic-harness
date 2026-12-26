// Rebuild both editable diagrams and bind the Lean check to files read back
// from a fresh directory. The scripts never execute Verilog.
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

const fixture = new URL('../../../docs/evidence/hdl/generate/stripes.v', import.meta.url);
const cli = fileURLToPath(new URL('../../../scripts/hdl-hierarchy.mjs', import.meta.url));
const cwd = mkdtempSync(join(tmpdir(), 'lean-generate-'));
const read = (name) => readFileSync(join(cwd, name), 'utf8');
const write = (name, text) => writeFileSync(join(cwd, name), text);
const sha = (text) => createHash('sha256').update(text).digest('hex');
const passed = { status: 'PASS', checked: 64 };
const names = [
  'expanded',
  'packaged',
  'assigned',
  'structural',
  'gates',
  'gateAssign',
  'gateStructural',
];
const goals = [
  'Stripes.count',
  'Stripes.connection',
  'Stripes.stripe',
  'Stripes.bankCorrect',
  'Stripes.actualConnections',
  'Stripes.actualCount',
  'Stripes.actualAt',
  ...names.map((n) => 'Stripes.' + n + 'Correct'),
  'AuditStripes.binding',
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
  const log = (result.stdout + result.stderr).replaceAll('\r\n', '\n').trim();
  assert.equal(result.status, status, log);
  return log;
}
const compile = (mod) => run('lean', ['-o', mod + '.olean', mod + '.lean']);

function build(label, source) {
  write(label + '.v', source);
  const parsed = readHierarchy(source, { top: 'stripes' });
  const files = { 'stripes.v': source };
  const chain = { files };
  for (const [mode, graph, assign, structural] of [
    ['packages', 'packaged', 'assigned', 'structural'],
    ['gates', 'gates', 'gateAssign', 'gateStructural'],
  ]) {
    const dir = label + '-' + mode;
    assert.deepEqual(
      JSON.parse(run(process.execPath, [cli, label + '.v', dir, 'stripes', mode])),
      passed,
    );
    for (const name of ['logic', 'generate', 'instances', 'buses', 'origins']) {
      const file = name + '.json';
      const text = read(dir + '/' + file);
      assert.deepEqual(parseUniqueJson(text), parsed[name]);
      if (mode === 'gates') assert.equal(text, files[file]);
      else files[file] = text;
    }
    for (const file of [
      'interface.json',
      'rebuilt.schematic.json',
      'pins.json',
      'comparison.json',
      'assign.v',
      'structural.v',
      'assign.map.json',
      'structural.map.json',
    ])
      files[mode + '/' + file] = read(dir + '/' + file);
    const data = (file) => parseUniqueJson(files[mode + '/' + file + '.json']);
    const diagram = data('rebuilt.schematic');
    assert.equal(diagram.format, 'schematic-project/1');
    const extracted = checkPackage(diagram.ir, data('interface'));
    assert.deepEqual(extracted.origins, data('pins'));
    chain[graph] = extracted.logic;
    chain[assign] = readVector(files[mode + '/assign.v']).logic;
    chain[structural] = readVector(files[mode + '/structural.v']).logic;
  }
  chain.expanded = parseUniqueJson(files['logic.json']);
  for (const name of names) assert.deepEqual(compareLogic(chain.expanded, chain[name]), passed);
  return chain;
}
function reject(chain, targets, metadata) {
  write('chain.json', JSON.stringify(chain));
  const log = run('lean', ['Stripes.lean'], 1);
  const failures = [...log.matchAll(/but is expected to have type\n  observe (\w+) a b init =/g)];
  assert.deepEqual(
    failures.map((m) => m[1]),
    targets,
    log,
  );
  assert.equal(log.includes('actual = unroll 3 0'), metadata, log);
}
function difference(before, after) {
  const result = compareLogic(before, after);
  assert.equal(result.status, 'FAIL');
  return result.counterexample;
}

try {
  const version = run('lean', ['--version']);
  assert.match(version, /version 4\.8\.0,/);
  const hashes = {};
  for (const name of [
    '../Lowering.lean',
    '../GateDecoder.lean',
    'Stripes.lean',
    'AuditStripes.lean',
  ]) {
    const file = name.split('/').at(-1);
    copyFileSync(new URL(name, import.meta.url), join(cwd, file));
    hashes[file] = sha(read(file));
  }
  compile('Lowering');
  assert.equal(compile('GateDecoder'), '');
  const source = readFileSync(fixture, 'utf8');
  const ok = build('ok', source);
  for (const [name, content] of Object.entries(ok.files)) hashes[name] = sha(content);
  const bytes = JSON.stringify(ok);
  write('chain.json', bytes);
  assert.equal(compile('Stripes'), '');
  assert.equal(compile('AuditStripes'), axioms);

  // Change only the archived named port table. The gates still implement
  // the right function, but the indexed correspondence is false.
  const metadata = structuredClone(ok);
  const instances = parseUniqueJson(ok.files['instances.json']);
  instances[1].connections.E.selection = [1];
  metadata.files['instances.json'] = JSON.stringify(instances);
  reject(metadata, [], true);

  // The wrong orientation survives all internal round trips.
  const reversed = build('reversed', source.replace('.E(B[i])', '.E(B[W-1-i])'));
  const wiring = difference(ok.expanded, reversed.expanded);
  reject(reversed, names, true);

  // Change one pin in just one of the four emitted files.
  const broken = structuredClone(ok);
  const file = 'ok-packages/assign.v';
  write(file, read(file).replace('U1_A & B[0]', 'U1_A & B[1]'));
  broken.files['packages/assign.v'] = read(file);
  broken.assigned = readVector(read(file)).logic;
  const output = difference(ok.expanded, broken.assigned);
  assert.deepEqual(output.differentOutputs, ['Y_3']);
  reject(broken, ['assigned'], false);

  const stale = structuredClone(ok);
  stale.files['stripes.v'] += '// newer revision\n';
  write('chain.json', JSON.stringify(stale));
  assert.match(run('lean', ['AuditStripes.lean'], 1), /but is expected to have type\n  frozen =/);

  // A compiled True cannot replace the required indexed theorem.
  write('chain.json', bytes);
  const proof = read('Stripes.lean');
  const fake = proof.replace(
    /theorem actualAt[^]*?(?=theorem expandedCorrect)/,
    'theorem actualAt : True := True.intro\n\n',
  );
  assert.notEqual(fake, proof);
  write('Stripes.lean', fake);
  assert.equal(compile('Stripes'), '');
  assert.match(run('lean', ['AuditStripes.lean'], 1), /wrong target: Stripes.actualAt/);
  write('Stripes.lean', proof);
  assert.equal(compile('Stripes'), '');
  assert.equal(compile('AuditStripes'), axioms);
  console.log(
    JSON.stringify({ version, goals, axioms: [], rows: 64, wiring, output, hashes }, null, 2),
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
