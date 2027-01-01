import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { auditLimits } from '../audit-limits.mjs';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  diagramGoals as goals,
  directRegisterLimit,
  sharedHintLimit,
} from '../../../packages/hdl/design-binding.js';
import { parseUniqueJson } from '../../../packages/core/json-text.js';
import {
  checkSequentialDiagram,
  mapSequentialDiagram,
  sequentialWireHints,
} from '../../../packages/hdl/sequential-diagram.js';
import { readSequentialHierarchy } from '../../../packages/hdl/sequential-hierarchy.js';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    check: { type: 'string' },
    segmented: { type: 'boolean' },
    indexed: { type: 'boolean' },
  },
});
const example = values.check === undefined;
const staged = values.segmented || values.indexed;
if (
  positionals.length !== (example ? 0 : 1) ||
  (example && staged) ||
  (values.segmented && values.indexed)
)
  throw Error('Use --check sequential.json diagram.json [--segmented | --indexed]');
const modules = [
  '../Lowering',
  '../sequential/Sequential',
  ...['Lexer', 'Grammar', 'Scalar', 'Equations', 'Equivalence', 'Validation', 'ReadArtifact'].map(
    (n) => '../frontend/' + n,
  ),
  ...['SVBits', 'SVGrammar', 'SVTrace', 'ReadSV'].map((n) => '../sv-frontend/' + n),
  '../physical/Encoded',
  '../physical/PinLogic',
  'Diagram',
  'Extract',
  'ReadDiagram',
  'DiagramProof',
  'DiagramAudit',
];
const sha = (text) => createHash('sha256').update(text).digest('hex');
const expected = (names) =>
  names.map((n) => "'" + n + "' does not depend on any axioms").join('\n');
const limit = 8 * 1024 * 1024;
function input(file) {
  const meta = statSync(file);
  if (!meta.isFile() || meta.size > limit) throw Error('Expected a regular file up to 8 MiB');
  const raw = readFileSync(file);
  if (raw.length > limit) throw Error('Input exceeds 8 MiB');
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw);
}
function candidate() {
  if (!example) return [input(values.check), input(positionals[0])];
  const source = input(
    new URL('../../../docs/evidence/hdl/composition/pipeline.sv', import.meta.url),
  );
  const { ir } = readSequentialHierarchy(source, { top: 'pipeline', parameters: { W: 2 } });
  const drawing = mapSequentialDiagram(ir, { mode: 'packages' });
  return [JSON.stringify(ir), JSON.stringify(drawing)];
}
const [source, diagram] = candidate();
const ir = parseUniqueJson(source);
const project = parseUniqueJson(diagram);
const sheet = project.format === 'schematic-project/1' ? project.ir : project;
const { bits } = checkSequentialDiagram(ir, sheet);
const wires = sequentialWireHints(ir);
const wide = wires.length > sharedHintLimit;
const banked = values.indexed && bits.length > directRegisterLimit;
if (wide || staged)
  modules.splice(
    modules.indexOf('DiagramProof'),
    0,
    '../scaled/ConeIndex',
    ...(staged
      ? [
          '../scaled/ConeLookup',
          '../artifact-json/ArtifactChunks',
          values.indexed ? '../scaled/ConeSchedule' : '../artifact-json/ArtifactBoard',
          ...(banked ? ['../artifact-json/ArtifactIndexed'] : []),
          '../artifact-json/ArtifactDrivers',
        ]
      : []),
  );
const files = {
  'sequential.json': source,
  'diagram.json': diagram,
  'hints.json': JSON.stringify(wires),
};
const dir = mkdtempSync(join(tmpdir(), 'lean-sequential-diagram-'));
const path = (name) => join(dir, name);
const read = (name) => readFileSync(path(name), 'utf8');
const write = (name, text) => writeFileSync(path(name), text);
const env = { LEAN_PATH: dir };
for (const key of [
  'PATH',
  'SystemRoot',
  'WINDIR',
  'TEMP',
  'TMP',
  'HOME',
  'USERPROFILE',
  'ELAN_HOME',
])
  if (process.env[key]) env[key] = process.env[key];
function lean(args, status = 0) {
  const result = spawnSync(
    process.env.SCHEMATIC_LEAN ?? 'lean',
    ['-j', '1', '-s', '65536', '-M', '1536', ...args],
    {
      env,
      cwd: dir,
      ...auditLimits(),
      maxBuffer: 256 * 1024,
      encoding: 'utf8',
    },
  );
  if (result.error) throw result.error;
  const text = (result.stdout + result.stderr).replaceAll('\r\n', '\n').trim();
  assert.equal(result.status, status, text);
  return text;
}
function compile(name) {
  assert.equal(
    lean(['-o', name + '.olean', name + '.lean']),
    name === 'Lowering'
      ? expected(['Lowering.fourNand', 'Lowering.expandCorrect', 'Lowering.lowerCorrect'])
      : '',
  );
}
function controls() {
  // Mutate the drawing directly in the Lean directory. Keep the IR, schedule
  // and proposed wire names fixed and bypass the JS pin checker here.
  const rejected = [];
  for (const [label, mutate] of [
    ['cross-package D', (s) => (s.components[1].terminals[2] = 'D1')],
    ['wrong clock', (s) => (s.components[1].terminals[11] = 'rst_n')],
    ['wrong reset', (s) => (s.components[0].terminals[1] = 'VCC')],
    ['forged pin roles', (s) => (s.components[0].package_units.A.Q = '2')],
    ['wrong supply', (s) => (s.components[0].power_unit_connections[7] = 'VCC')],
    ['shorted inverse output', (s) => (s.components[0].terminals[6] = 'out_1')],
    ['gate input', (s) => (s.components[2].terminals[9] = 'Q2')],
    ['crossed port', (s) => (s.source.sequential_ports.at(-1).net = 'out_1')],
  ]) {
    const changed = JSON.parse(diagram);
    mutate(changed);
    write('diagram.json', JSON.stringify(changed));
    assert.match(
      lean(['DiagramProof.lean'], 1),
      /DiagramProof\.lean:.*error: type mismatch[\s\S]+extract frozen/,
    );
    rejected.push(label);
  }
  write('diagram.json', diagram + '\n');
  assert.match(lean(['DiagramAudit.lean'], 1), /but is expected to have type\s+frozen =/);
  write('diagram.json', diagram);
  const forged = structuredClone(wires);
  forged[1][1] = forged[0][1];
  write('hints.json', JSON.stringify(forged));
  assert.match(lean(['DiagramProof.lean'], 1), /type mismatch[\s\S]+extract frozen/);
  write('hints.json', files['hints.json']);
  const proof = read('DiagramProof.lean');
  const weak = proof.replace(
    'Diagram.Verified frozen := Diagram.verified _ evidence',
    'True := True.intro',
  );
  assert.notEqual(weak, proof);
  write('DiagramProof.lean', weak);
  compile('DiagramProof');
  assert.match(lean(['DiagramAudit.lean'], 1), /wrong target: DiagramProof.correct/);
  return [...rejected, 'stale bytes', 'aliased input hints', 'weakened theorem'];
}
try {
  const hashes = {};
  const templates = values.indexed
    ? {
        'ArtifactDrivers.lean': banked
          ? '../artifact-json/ArtifactBanks.lean'
          : '../artifact-json/ArtifactIndexed.lean',
        'DiagramProof.lean': '../artifact-json/ArtifactLayout.lean',
      }
    : values.segmented
      ? { 'DiagramProof.lean': '../artifact-json/ArtifactDrawing.lean' }
      : wide
        ? { 'DiagramProof.lean': 'WideProof.lean' }
        : {};
  for (const file of ['../lean-toolchain', ...modules.map((m) => m + '.lean')]) {
    const name = basename(file);
    const src = templates[name] ?? file;
    copyFileSync(new URL(src, import.meta.url), path(name));
    hashes[basename(src)] = sha(readFileSync(path(name)));
  }
  for (const [name, text] of Object.entries(files)) {
    if (Buffer.byteLength(text) > limit) throw Error(name + ' exceeds 8 MiB');
    write(name, text);
  }
  const version = lean(['--version']);
  assert.match(version, /^Lean \(version 4\.8\.0,/);
  for (const name of modules.slice(0, -1)) compile(basename(name));
  assert.equal(lean(['DiagramAudit.lean']), expected(goals));
  const receipts = [
    {
      module: sheet.document_id,
      registers: bits.length,
      components: sheet.components.length,
      hashes: Object.fromEntries(Object.keys(files).map((n) => [n, sha(readFileSync(path(n)))])),
    },
  ];
  const rejected = example ? controls() : undefined;
  console.log(JSON.stringify({ version, goals, axioms: [], receipts, rejected, hashes }, null, 2));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
