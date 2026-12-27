import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { tokenizeVerilog } from '../../../packages/hdl/read-verilog.js';
import { validateSequentialVector } from '../../../packages/logic/sequential-vector.js';
import { prepare } from '../composition/candidate.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    check: { type: 'string' },
    param: { type: 'string', multiple: true },
    ir: { type: 'string' },
    emitted: { type: 'string' },
  },
});
const example = values.check === undefined;
if (example ? positionals.length || Object.keys(values).length : positionals.length !== 1)
  throw Error(
    'Use --check FILE.sv TOP [--param W=2] [--ir sequential.json] [--emitted emitted.sv]',
  );
const inputs = [
  '../Lowering',
  '../sequential/Sequential',
  ...['Lexer', 'Grammar', 'Scalar', 'Equations', 'Equivalence', 'Validation', 'ReadArtifact'].map(
    (n) => '../frontend/' + n,
  ),
  ...['SVBits', 'SVGrammar', 'SVTrace', 'ReadSV'].map((n) => '../sv-frontend/' + n),
  ...['Hierarchy', 'Composition', 'VerifyComposition', 'Emission', 'ReadComposition'].map(
    (n) => '../composition/' + n,
  ),
  'Nested',
  'LeafTrace',
  'VerifyNested',
  'ReadNested',
];
const sourceGoals = [
  'HDL.accepted',
  'HDL.deterministic',
  'HDL.total',
  'HDL.uniqueOutputs',
  'HDL.sameCorrect',
  'SV.traces',
  'Composition.localEq',
  'Composition.simultaneous',
  'Composition.traces',
  'Nested.connections',
  'Nested.isolated',
  'Nested.network',
  'Nested.sampled',
  'Nested.simultaneous',
  'Nested.histories',
  'Nested.verified',
  'NestedProof.recursiveEq',
  'NestedProof.evidence',
  'NestedProof.correct',
  'NestedAudit.binding',
];
const flatGoals = [
  'Composition.seedKeys',
  'Composition.emitStep',
  'Nested.emits',
  'NestedEmission.evidence',
  'NestedEmission.correct',
  'OutputAudit.binding',
];
const dir = mkdtempSync(join(tmpdir(), 'lean-nested-'));
const path = (name) => join(dir, name);
const read = (name) => readFileSync(path(name), 'utf8');
const write = (name, text) => writeFileSync(path(name), text);
const sha = (name) =>
  createHash('sha256')
    .update(readFileSync(path(name)))
    .digest('hex');
const expected = (names) =>
  names.map((n) => "'" + n + "' does not depend on any axioms").join('\n');
function lean(args, code = 0) {
  const result = spawnSync(
    process.env.SCHEMATIC_LEAN || 'lean',
    ['-j', '1', '-s', '65536', '-M', '1700', ...args],
    {
      cwd: dir,
      timeout: 180000,
      killSignal: 'SIGKILL',
      maxBuffer: 256 * 1024,
      encoding: 'utf8',
      env: { ...process.env, LEAN_PATH: dir },
    },
  );
  if (result.error) throw result.error;
  const log = (result.stdout + result.stderr).replaceAll('\r\n', '\n').trim();
  assert.equal(result.status, code, log);
  return log;
}
function compile(name) {
  const log = lean(['-o', name + '.olean', name + '.lean']);
  assert.equal(
    log,
    name === 'Lowering'
      ? expected(['Lowering.fourNand', 'Lowering.expandCorrect', 'Lowering.lowerCorrect'])
      : '',
  );
}
function negative() {
  const source = read('source.sv');
  const ir = read('sequential.json');
  const instances = read('instances.json');
  const hints = read('hints.json');
  const rejected = [];
  function reject(label, name, text, pattern, checker = 'NestedAudit') {
    const saved = read(name);
    assert.notEqual(text, saved);
    write(name, text);
    assert.match(lean([checker + '.lean'], 1), pattern);
    write(name, saved);
    rejected.push(label);
  }
  const stale = /but is expected to have type\s+files =/;
  reject('stale HDL', 'source.sv', source + '// changed\n', stale);
  reject('wrong top parameter', 'parameters.json', '{"W":3}', /parameters disagree/);
  for (const [label, change] of [
    ['repeated private path', (rows) => (rows[4].path = rows[1].path)],
    ['aliased state', (rows) => (rows[4].state = rows[1].state)],
    ['inner control binding', (rows) => (rows[2].connections.clk = 'r')],
    ['outer data binding', (rows) => (rows[3].connections.x = 'data')],
    ['inner specialization', (rows) => (rows[5].parameters.N = 3)],
  ]) {
    const rows = JSON.parse(instances);
    change(rows);
    reject(label, 'instances.json', JSON.stringify(rows), /instance bindings disagree/);
  }
  // Modify the actual clause and its lexical hint together. The new
  // net is in scope, but the sibling now samples a different clock.
  const bad = source.replace('.clk(c)', '.clk(r)');
  const tokens = tokenizeVerilog(bad, { hierarchy: true, sequential: true, ranges: true })
    .slice(0, -1)
    .map((t) => t.text);
  write('hints.json', JSON.stringify({ ...JSON.parse(hints), tokens }));
  reject('cross-layer clock', 'source.sv', bad, /nested hierarchy rejected/);
  write('hints.json', hints);
  reject(
    'changed emitted edge',
    'emitted.sv',
    read('emitted.sv').replace('posedge clk', 'negedge clk'),
    /has type\s+output = output : Prop\s+but is expected to have type/,
    'OutputAudit',
  );
  const bypass = JSON.parse(ir);
  const target = bypass.core.registers[4].next;
  bypass.core.logic.ports.find((p) => p.name === target).source = 'data_1';
  write('sequential.json', JSON.stringify(validateSequentialVector(bypass)));
  assert.equal(lean(['Bypass.lean']), expected(['Bypass.rejected']));
  write('sequential.json', ir);
  // Compile a genuinely weaker claim with the same name. The separate
  // audit requires the original full statement.
  const proof = read('NestedProof.lean');
  const weak = proof.replace(
    'Nested.Verified frozen t := Nested.verified _ _ evidence',
    'True := True.intro',
  );
  assert.notEqual(proof, weak);
  write('NestedProof.lean', weak);
  compile('NestedProof');
  assert.match(lean(['NestedAudit.lean'], 1), /wrong target: NestedProof.correct/);
  rejected.push('weakened theorem');
  return {
    rejected,
    refuted: ['crossed D'],
    counterexample: { target, data: ['10', '00'], expected: ['00', '00'], actual: ['00', '10'] },
  };
}

try {
  const opts = example
    ? {
        check: fileURLToPath(
          new URL('../../../docs/evidence/hdl/nested/tower.sv', import.meta.url),
        ),
        top: 'tower',
        param: ['W=2'],
        emitted: path('out/emitted.sv'),
      }
    : { ...values, top: positionals[0] };
  const { files, summary } = prepare(opts, path('out'));
  const withEmission = example || values.emitted !== undefined;
  const goals = withEmission ? [...sourceGoals, ...flatGoals] : sourceGoals;
  const hashes = {};
  for (const file of [
    '../lean-toolchain',
    ...[...inputs, 'NestedProof', 'NestedAudit', 'NestedEmission', 'OutputAudit', 'Bypass'].map(
      (n) => n + '.lean',
    ),
  ]) {
    const name = basename(file);
    copyFileSync(new URL(file, import.meta.url), path(name));
    hashes[name] = sha(name);
  }
  const version = lean(['--version']);
  assert.match(version, /^Lean \(version 4\.8\.0,/);
  for (const name of inputs) compile(basename(name));

  for (const [name, text] of Object.entries(files)) write(name, text);
  compile('NestedProof');
  assert.equal(lean(['NestedAudit.lean']), expected(sourceGoals));
  if (withEmission) {
    compile('NestedEmission');
    assert.equal(lean(['OutputAudit.lean']), expected(flatGoals));
  }
  const receipts = [
    { ...summary, hashes: Object.fromEntries(Object.keys(files).map((n) => [n, sha(n)])) },
  ];
  const negativeChecks = example ? negative() : undefined;
  console.log(
    JSON.stringify({ version, goals, axioms: [], receipts, negativeChecks, hashes }, null, 2),
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
