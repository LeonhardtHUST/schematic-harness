import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepareDesign } from '../../../packages/hdl/design.js';
import { load } from '../temporal-json/candidate.mjs';
import { expected, kernel, temporalModules } from '../temporal-json/kernel.mjs';
import { input, prepare } from './candidate.mjs';

const source = new URL('../../../docs/evidence/hdl/nested/tower.sv', import.meta.url);
function fixture() {
  const spec = {
    kind: 'composition',
    top: 'tower',
    params: ['W=2'],
    mode: 'packages',
    source: load(source),
  };
  return prepare(prepareDesign(spec).files, spec.top, spec.params);
}

const goals = [
  'Artifact.exactDecode',
  'Artifact.unique',
  'Artifact.wires',
  'Artifact.histories',
  'Artifact.traces',
  'Artifact.verified',
  'ArtifactCase.evidence',
  'ArtifactProof.instanceTokens',
  'ArtifactProof.instanceTree',
  'ArtifactProof.instanceTable',
  'ArtifactProof.sheetTokens',
  'ArtifactProof.sheetTree',
  'ArtifactProof.sheetPins',
  'ArtifactProof.decoded',
  'ArtifactProof.correct',
  'ArtifactAudit.binding',
];
const example = process.argv.length === 2;
const { files, summary, hints, wires } = example ? fixture() : input(process.argv.slice(2));
const nested = Object.hasOwn(files, 'instances.json');
const wide = wires?.length > 40;
const split = wires && (wide || files['diagram.json'].length > 8192);
const kind = nested ? (wires ? 'JointCase' : 'TableCase') : 'SheetCase';
const modules = [
  ...temporalModules,
  ...['Hierarchy', 'Composition', 'VerifyComposition', 'Emission', 'ReadComposition'].map(
    (n) => '../composition/' + n,
  ),
  ...['Nested', 'LeafTrace', 'VerifyNested', 'ReadNested'].map((n) => '../nested/' + n),
  '../physical/Encoded',
  '../physical/PinLogic',
  '../scaled/ConeIndex',
  ...(wide ? ['../scaled/ConeLookup'] : []),
  ...['Diagram', 'Extract', 'ReadDiagram'].map((n) => '../sequential-diagram/' + n),
  'ArtifactJSON',
  'ArtifactTables',
  'ReadArtifactJSON',
  'ArtifactLink',
  ...(split ? ['ArtifactChunks'] : []),
];
const targets = [
  '../temporal-json/TemporalProof',
  ...(nested
    ? ['../nested/NestedProof']
    : [wide ? 'ArtifactSource' : '../sv-frontend/SVEvidence', '../sv-frontend/SVProof']),
  ...(wide
    ? ['ArtifactBoard', 'ArtifactDrivers', 'ArtifactDrawing']
    : wires
      ? ['../sequential-diagram/DiagramProof']
      : []),
  kind,
  ...(split
    ? ['ArtifactSections', 'ArtifactScan', 'ArtifactFields', 'ArtifactPins', 'ArtifactWide']
    : ['ArtifactProof']),
  'ArtifactAudit',
  ...(example ? ['Rejected'] : []),
];

const dir = mkdtempSync(join(tmpdir(), 'lean-artifact-json-'));
const { path, write, sha, lean, compile, build } = kernel(dir);

function controls() {
  const inst = files['instances.json'],
    drawing = files['diagram.json'];
  // Submit malformed and changed inputs to the kernel without JS preflight.
  const rows = JSON.parse(inst);
  const changed = structuredClone(rows);
  changed[2].connections.clk = 'r';
  write('changed.json', JSON.stringify(changed));
  write('duplicate.json', JSON.stringify([rows[1], rows[1]]));
  const negative = [
    'duplicate key',
    'escaped key alias',
    'missing field',
    'trailing input',
    'repeated path',
    'changed inner clock',
    'unknown diagram field',
    'repeated pin',
    'wire swap',
  ];
  assert.equal(
    lean(['Rejected.lean']),
    expected(
      [
        'duplicate',
        'escaped',
        'missing',
        'trailing',
        'repeated',
        'crossed',
        'unknown',
        'repeatedPin',
        'swapped',
        'spelling',
      ].map((name) => 'Rejected.' + name),
    ),
  );
  for (const [file, text] of [
    ['instances.json', inst],
    ['diagram.json', drawing],
  ]) {
    write(file, text + '\n');
    assert.match(
      lean(['ArtifactAudit.lean'], 1),
      file === 'instances.json'
        ? /but is expected to have type\s+source =/
        : /but is expected to have type\s+board =/,
    );
    write(file, text);
    negative.push('stale ' + file);
  }
  return negative;
}

try {
  for (const [name, text] of Object.entries(files)) write(name, text);
  const { version, hashes } = build(import.meta.url, modules, targets);
  // Both existing readers call their hint file hints.json. Keep their inputs
  // separate and reload both in the final independent audit.
  if (wires) {
    write('wires.json', JSON.stringify(wires));
    copyFileSync(path('wires.json'), path('hints.json'));
    if (wide) {
      compile('ArtifactBoard');
      compile('ArtifactDrivers');
      copyFileSync(path('ArtifactDrawing.lean'), path('DiagramProof.lean'));
    }
    compile('DiagramProof');
  }
  write('hints.json', hints);
  if (nested) compile('NestedProof');
  else {
    if (wide) copyFileSync(path('ArtifactSource.lean'), path('SVEvidence.lean'));
    compile('SVEvidence');
    compile('SVProof');
  }
  compile('TemporalProof');
  copyFileSync(path(kind + '.lean'), path('ArtifactCase.lean'));
  compile('ArtifactCase');
  if (split) {
    compile('ArtifactSections');
    compile('ArtifactScan');
    compile('ArtifactFields');
    compile('ArtifactPins');
    copyFileSync(path('ArtifactWide.lean'), path('ArtifactProof.lean'));
  }
  compile('ArtifactProof');
  assert.equal(lean(['ArtifactAudit.lean']), expected(goals));
  const receipts = [
    { ...summary, hashes: Object.fromEntries(Object.keys(files).map((n) => [n, sha(n)])) },
  ];
  const rejected = example ? controls() : undefined;
  console.log(JSON.stringify({ version, goals, axioms: [], receipts, rejected, hashes }, null, 2));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
