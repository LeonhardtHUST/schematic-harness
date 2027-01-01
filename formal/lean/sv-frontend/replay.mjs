import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { auditLimits } from '../audit-limits.mjs';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { sourceGoals as goals } from '../../../packages/hdl/design-binding.js';
import { validateSequentialVector } from '../../../packages/logic/sequential-vector.js';
import { evaluateLogic } from '../../../packages/logic/index.js';
import { prepare } from './candidate.mjs';

const { values } = parseArgs({
  options: {
    check: { type: 'string' },
    vector: { type: 'boolean' },
    segmented: { type: 'boolean' },
    indexed: { type: 'boolean' },
    param: { type: 'string', multiple: true },
    ir: { type: 'string' },
  },
});
const staged = values.segmented || values.indexed;
if (
  (values.check === undefined && Object.keys(values).length) ||
  (staged && !values.vector) ||
  (values.segmented && values.indexed)
)
  throw Error(
    'Use --check FILE.sv [--vector [--segmented | --indexed]] [--param W=3] [--ir sequential.json]',
  );
const inputs = [
  '../Lowering',
  '../sequential/Sequential',
  ...['Lexer', 'Grammar', 'Scalar', 'Equations', 'Equivalence', 'Validation', 'ReadArtifact'].map(
    (n) => '../frontend/' + n,
  ),
  'SVBits',
  'SVGrammar',
  'SVTrace',
  'ReadSV',
  ...(staged
    ? [
        '../scaled/ConeIndex',
        '../temporal-json/Temporal',
        '../temporal-json/ReadTemporal',
        '../artifact-json/ArtifactChunks',
      ]
    : []),
  ...(values.indexed
    ? [
        '../physical/Encoded',
        '../physical/PinLogic',
        '../scaled/ConeLookup',
        '../scaled/ConeSchedule',
        '../scaled/ConeTheory',
        '../nested/IndexedOutputs',
        '../artifact-json/ParseStep',
      ]
    : []),
];
const dir = mkdtempSync(join(tmpdir(), 'lean-sv-'));
const path = (name) => join(dir, name);
const read = (name) => readFileSync(path(name), 'utf8');
const write = (name, content) => writeFileSync(path(name), content);
const sha = (name) =>
  createHash('sha256')
    .update(readFileSync(path(name)))
    .digest('hex');
const fixture = (name) =>
  fileURLToPath(new URL('../../../docs/evidence/hdl/' + name + '.sv', import.meta.url));
const expected = (names) =>
  names.map((name) => "'" + name + "' does not depend on any axioms").join('\n');
function lean(args, code = 0) {
  const result = spawnSync(
    process.env.SCHEMATIC_LEAN || 'lean',
    ['-j', '1', '-s', '65536', '-M', staged ? '1536' : '2048', ...args],
    {
      cwd: dir,
      ...auditLimits(staged ? 180000 : 300000),
      maxBuffer: 256 * 1024,
      encoding: 'utf8',
      env: { ...process.env, LEAN_PATH: dir },
    },
  );
  if (result.error) throw result.error;
  const text = (result.stdout + result.stderr).replaceAll('\r\n', '\n').trim();
  assert.equal(result.status, code, text);
  return text;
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
function prove({ files, summary }) {
  for (const [name, content] of Object.entries(files)) write(name, content);
  if (values.indexed) compile('ArtifactCut');
  compile('SVEvidence');
  compile('SVProof');
  assert.equal(lean(['SVAudit.lean']), expected(goals));
  return {
    ...summary,
    hashes: Object.fromEntries(Object.keys(files).map((name) => [name, sha(name)])),
  };
}
function negative() {
  const sv = read('source.sv');
  const ir = read('sequential.json');
  const restore = () => write('sequential.json', ir);

  // Keep hints and graph fixed. Even a trailing comment invalidates
  // the theorem binding the file bytes to the checked value.
  write('source.sv', sv + '// stale\n');
  assert.match(lean(['SVAudit.lean'], 1), /but is expected to have type\s+frozen =/);
  write('source.sv', sv.replace(/^module /, 'modulf '));
  assert.equal(lean(['WrongBytes.lean']), expected(['WrongBytes.rejected']));
  write('source.sv', sv);

  const params = read('parameters.json');
  write('parameters.json', '{"W":3,"HI":5}');
  assert.match(lean(['SVAudit.lean'], 1), /specialized parameters disagree/);
  write('parameters.json', params);

  const modified = JSON.parse(ir);
  modified.core.clock.edge = 'negedge';
  validateSequentialVector(modified);
  write('sequential.json', JSON.stringify(modified));
  assert.equal(lean(['WrongInterface.lean']), expected(['WrongInterface.rejected']));

  // Reverse data significance, while preserving the physical names and
  // the width. Keep the flat port order consistent with that alteration.
  const swapped = JSON.parse(ir);
  const data = swapped.ports.find((g) => g.name === 'data');
  [data.left, data.right] = [data.right, data.left];
  data.bits.reverse();
  swapped.core.portOrder = swapped.ports.flatMap((p) => p.bits.map((b) => b.name));
  validateSequentialVector(swapped);
  write('sequential.json', JSON.stringify(swapped));
  assert.equal(lean(['WrongInterface.lean']), expected(['WrongInterface.rejected']));

  const wiring = JSON.parse(ir);
  const d = wiring.core.registers[0].next;
  const port = wiring.core.logic.ports.find((p) => p.name === d);
  const bits = Object.fromEntries(
    wiring.core.logic.ports
      .filter((p) => p.direction === 'input')
      .map((p) => [p.name, Number(p.name === 'en')]),
  );
  const source = evaluateLogic(wiring.core.logic, bits)[d];
  assert.notEqual(port.source, 'en');
  port.source = 'en';
  validateSequentialVector(wiring);
  const actual = evaluateLogic(wiring.core.logic, bits)[d];
  assert.deepEqual([d, source, actual], ['_seq0', 0, 1]);
  write('sequential.json', JSON.stringify(wiring));
  assert.equal(lean(['WrongD.lean']), expected(['WrongD.rejected']));
  restore();

  const proof = read('SVProof.lean');
  const fake = proof.replace('SV.Verified frozen := SV.verified _ evidence', 'True := True.intro');
  assert.notEqual(fake, proof);
  write('SVProof.lean', fake);
  compile('SVProof');
  assert.match(lean(['SVAudit.lean'], 1), /wrong target: SVProof.correct/);
  return {
    refuted: ['stale tokens', 'wrong edge', 'reversed data range', 'wrong D'],
    rejected: ['stale source', 'wrong parameter file', 'weakened theorem'],
    counterexample: { highInputs: ['en'], driver: d, state: 'q[2]', source, actual },
  };
}

try {
  const cases =
    values.check === undefined
      ? [
          { check: fixture('sequential/counter') },
          { check: fixture('state-vector/lanes'), vector: true },
          { check: fixture('registers/capture'), vector: true, param: ['W=3'] },
        ]
      : [values];
  const candidates = cases.map((opts, i) => prepare(opts, path('out' + i)));
  const hashes = {};
  const templates = values.indexed
    ? {
        'ReadTemporal.lean': '../artifact-json/ArtifactReader.lean',
        'SVEvidence.lean': '../artifact-json/ArtifactVector.lean',
      }
    : values.segmented
      ? { 'SVEvidence.lean': '../artifact-json/ArtifactSource.lean' }
      : {};
  for (const file of [
    '../lean-toolchain',
    ...[
      ...inputs,
      ...(values.indexed ? ['../artifact-json/ArtifactCut'] : []),
      'SVEvidence',
      'SVProof',
      'SVAudit',
      'WrongBytes',
      'WrongD',
      'WrongInterface',
    ].map((n) => n + '.lean'),
  ]) {
    const name = basename(file);
    const src = templates[name] ?? file;
    copyFileSync(new URL(src, import.meta.url), path(name));
    hashes[basename(src)] = sha(name);
  }
  const version = lean(['--version']);
  assert.match(version, /^Lean \(version 4\.8\.0,/);
  for (const name of inputs) compile(basename(name));
  const receipts = candidates.map(prove);
  const negativeChecks = values.check === undefined ? negative() : undefined;
  console.log(
    JSON.stringify({ version, goals, axioms: [], receipts, negativeChecks, hashes }, null, 2),
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
