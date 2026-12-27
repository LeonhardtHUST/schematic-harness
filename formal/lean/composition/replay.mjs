import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { validateSequentialVector } from '../../../packages/logic/sequential-vector.js';
import { prepare } from './candidate.mjs';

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
  'Hierarchy',
  'Composition',
  'VerifyComposition',
  'Emission',
  'ReadComposition',
];
const sourceGoals = [
  'HDL.accepted',
  'HDL.deterministic',
  'HDL.total',
  'HDL.uniqueOutputs',
  'HDL.sameCorrect',
  'SV.traces',
  'Composition.shared',
  'Composition.isolated',
  'Composition.changeView',
  'Composition.composeEq',
  'Composition.solutions',
  'Composition.sampled',
  'Composition.simultaneous',
  'Composition.traces',
  'Composition.verified',
  'CompositionProof.evidence',
  'CompositionProof.correct',
  'CompositionAudit.binding',
];
const flatGoals = [
  'Composition.seedKeys',
  'Composition.emitStep',
  'Composition.emits',
  'EmissionProof.evidence',
  'EmissionProof.correct',
  'EmissionAudit.binding',
];
const dir = mkdtempSync(join(tmpdir(), 'lean-composition-'));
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
    ['-j', '1', '-s', '65536', '-M', '2048', ...args],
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
  write('source.sv', source + '// changed\n');
  assert.match(lean(['CompositionAudit.lean'], 1), /but is expected to have type\s+frozen =/);
  write('source.sv', source);
  const bad = JSON.parse(instances);
  bad[1].state = bad[0].state;
  write('instances.json', JSON.stringify(bad));
  assert.match(lean(['CompositionAudit.lean'], 1), /instance bindings disagree/);
  write('instances.json', instances);
  const params = read('parameters.json');
  write('parameters.json', '{"W":3}');
  assert.match(lean(['CompositionAudit.lean'], 1), /parameters disagree/);
  write('parameters.json', params);
  const emitted = read('emitted.sv');
  write('emitted.sv', emitted.replace('posedge clk', 'negedge clk'));
  assert.match(lean(['EmissionProof.lean'], 1), /type mismatch/);
  write('emitted.sv', emitted);
  for (const change of [
    (c) => {
      c.clock.edge = 'negedge';
    },
    (c) => {
      c.reset.kind = 'sync';
    },
    (c) => {
      c.reset.active = 1;
    },
    (c) => {
      c.registers[2].reset = 1;
    },
    (c, ps) => {
      [ps[0], ps[1]] = [ps[1], ps[0]];
      [c.portOrder[0], c.portOrder[1]] = [c.portOrder[1], c.portOrder[0]];
    },
    (c, ps) => {
      const data = ps[2];
      [data.left, data.right] = [data.right, data.left];
      data.bits.reverse();
      c.portOrder = ps.flatMap((p) => p.bits.map((b) => b.name));
    },
  ]) {
    const candidate = JSON.parse(ir);
    change(candidate.core, candidate.ports);
    write('sequential.json', JSON.stringify(validateSequentialVector(candidate)));
    assert.equal(lean(['ControlFault.lean']), expected(['ControlFault.rejected']));
  }
  const bypass = JSON.parse(ir);
  const target = bypass.core.registers[2].next;
  bypass.core.logic.ports.find((p) => p.name === target).source = 'data_1';
  write('sequential.json', JSON.stringify(validateSequentialVector(bypass)));
  assert.equal(lean(['CrossedD.lean']), expected(['CrossedD.rejected']));
  write('sequential.json', ir);
  const proof = read('CompositionProof.lean');
  const weak = proof.replace(
    'Composition.Verified frozen := Composition.verified _ evidence',
    'True := True.intro',
  );
  assert.notEqual(proof, weak);
  write('CompositionProof.lean', weak);
  compile('CompositionProof');
  assert.match(lean(['CompositionAudit.lean'], 1), /wrong target: CompositionProof.correct/);
  return {
    refuted: [
      'wrong edge',
      'wrong reset kind',
      'wrong reset polarity',
      'wrong reset bit',
      'swapped ports',
      'reversed range',
      'crossed D',
    ],
    rejected: [
      'stale source',
      'aliased state paths',
      'wrong specialization',
      'wrong emitted edge',
      'weakened theorem',
    ],
    counterexample: { target, data: '10', before: ['00', '00'], expected: '00', actual: '10' },
  };
}

try {
  const cases = example
    ? ['exchange', 'pipeline'].map((top) => ({
        check: fileURLToPath(
          new URL('../../../docs/evidence/hdl/composition/' + top + '.sv', import.meta.url),
        ),
        top,
        param: ['W=2'],
        emitted: path(top + '/emitted.sv'),
      }))
    : [{ ...values, top: positionals[0] }];
  const candidates = cases.map((opts, i) => prepare(opts, path(example ? opts.top : 'out' + i)));
  const withEmission = example || values.emitted !== undefined;
  const goals = withEmission ? [...sourceGoals, ...flatGoals] : sourceGoals;
  const hashes = {};
  for (const file of [
    '../lean-toolchain',
    ...[
      ...inputs,
      'CompositionProof',
      'CompositionAudit',
      'EmissionProof',
      'EmissionAudit',
      'ControlFault',
      'CrossedD',
    ].map((n) => n + '.lean'),
  ]) {
    const name = basename(file);
    copyFileSync(new URL(file, import.meta.url), path(name));
    hashes[name] = sha(name);
  }
  const version = lean(['--version']);
  assert.match(version, /^Lean \(version 4\.8\.0,/);
  for (const name of inputs) compile(basename(name));
  const receipts = candidates.map(({ files, summary }) => {
    for (const [name, text] of Object.entries(files)) write(name, text);
    compile('CompositionProof');
    assert.equal(lean(['CompositionAudit.lean']), expected(sourceGoals));
    if (withEmission) {
      compile('EmissionProof');
      assert.equal(lean(['EmissionAudit.lean']), expected(flatGoals));
    }
    return { ...summary, hashes: Object.fromEntries(Object.keys(files).map((n) => [n, sha(n)])) };
  });
  const negativeChecks = example ? negative() : undefined;
  console.log(
    JSON.stringify({ version, goals, axioms: [], receipts, negativeChecks, hashes }, null, 2),
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
