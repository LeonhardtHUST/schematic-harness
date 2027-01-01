import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { prepareDesign } from '../../../packages/hdl/design.js';
import { load } from '../temporal-json/candidate.mjs';
import { expected, kernel, temporalModules } from '../temporal-json/kernel.mjs';
import {
  artifactGoals as goals,
  diagramGoals,
  directRegisterLimit,
  fieldProof,
  jointProof,
  sharedHintLimit,
  splitProof,
  nestedGoals,
  sourceGoals,
  temporalGoals,
} from '../../../packages/hdl/design-binding.js';
import { input, prepare } from './candidate.mjs';

function fixture(capture) {
  const source = capture ? 'registers/capture.sv' : 'nested/tower.sv';
  const spec = {
    kind: capture ? 'sequential' : 'composition',
    top: capture ? 'capture' : 'tower',
    params: [capture ? 'W=16' : 'W=2'],
    mode: 'packages',
    source: load(new URL('../../../docs/evidence/hdl/' + source, import.meta.url)),
  };
  return prepare(prepareDesign(spec).files, spec.top, spec.params);
}

const example = process.argv.length === 2;
const probe = process.argv.length === 3 && process.argv[2] === '--workbench-controls';
const nestedProbe = process.argv.length === 3 && process.argv[2] === '--workbench-nested-controls';
const { nestedControls } = nestedProbe ? await import('../nested/controls.mjs') : {};
const requested = process.argv[2] === '--workbench-pipeline';
const faults = new Map([
  ['--workbench-bypass', 'bypass'],
  ['--workbench-reset-fault', 'reset'],
  ['--workbench-early', 'early'],
  ['--workbench-crossed', 'crossed'],
  ['--workbench-rotated', 'rotated'],
  ['--workbench-selected', 'selected'],
]);
const fault = process.argv.length === 3 ? faults.get(process.argv[2]) : undefined;
const pipeline = requested || fault || nestedProbe;
const checks = pipeline ? await import('../nested/pipeline.mjs') : null;
const download = requested ? await checks.pipelineInput(process.argv.slice(3)) : null;
const lanes = download?.lanes;
const classic = process.argv[2] === '--workbench-classic';
const indexed = probe || pipeline || process.argv[2] === '--workbench';
const shared = indexed || classic;
const candidate =
  download?.candidate ??
  (fault
    ? checks[fault + 'Fixture']()
    : nestedProbe
      ? checks.nestedFixture()
      : example || probe
        ? fixture(probe)
        : input(process.argv.slice(shared ? 3 : 2)));
const { files, summary, hints, wires } = candidate;
const nested = Object.hasOwn(files, 'instances.json');
const wide = wires?.length > sharedHintLimit;
const banked = indexed && summary.registers > directRegisterLimit;
if (classic && nested) throw Error('Expected a classic single-module drawing');
if (shared && (!wide || (nested && !summary.paths.some((p) => p.split('.').length > 2))))
  throw Error('Expected a wide single-module or nested drawing');
const fields = shared ? fieldProof(indexed, wires.length) : 'ArtifactFields';
const split = wires && splitProof(wires.length, files['diagram.json'].length);
const kind = nested ? (wires ? 'JointCase' : 'TableCase') : 'SheetCase';
const dependencies = [
  ...['Hierarchy', 'Composition', 'VerifyComposition', 'Emission', 'ReadComposition'].map(
    (n) => '../composition/' + n,
  ),
  ...['Nested', 'LeafTrace', 'VerifyNested', 'ReadNested'].map((n) => '../nested/' + n),
  '../physical/Encoded',
  '../physical/PinLogic',
  '../scaled/ConeIndex',
  ...(wide ? ['../scaled/ConeLookup'] : []),
  ...(indexed
    ? ['../scaled/ConeSchedule', '../scaled/ConeTheory', '../nested/IndexedOutputs']
    : []),
  ...['Diagram', 'Extract', 'ReadDiagram'].map((n) => '../sequential-diagram/' + n),
  'ArtifactJSON',
  'ArtifactTables',
  'ReadArtifactJSON',
  'ArtifactLink',
  ...(indexed ? ['ParseStep'] : []),
];
const chunks = split ? ['ArtifactChunks'] : [];
const modules = [...temporalModules, ...dependencies, ...chunks];
// Keep existing receipts replayable, including the original 16-bit workbench.
// Select only repository templates. No input determines a filename.
const templates = {
  'ArtifactCase.lean': kind + '.lean',
  ...(split && {
    'ArtifactProof.lean': jointProof(indexed, summary.registers, summary.paths) + '.lean',
    'ArtifactFields.lean': fields + '.lean',
  }),
  ...(wide && {
    'SVEvidence.lean': 'ArtifactSource.lean',
    'DiagramProof.lean': 'ArtifactDrawing.lean',
  }),
  ...(indexed && {
    'ArtifactDrivers.lean': banked ? 'ArtifactBanks.lean' : 'ArtifactIndexed.lean',
    'DiagramProof.lean': 'ArtifactLayout.lean',
    'SVEvidence.lean': 'ArtifactVector.lean',
    'NestedProof.lean': '../nested/NestedWide.lean',
    'ArtifactPins.lean': 'ArtifactRouted.lean',
  }),
  ...(fields === 'ArtifactRender' && {
    'ReadTemporal.lean': 'ArtifactReader.lean',
    'TemporalProof.lean': 'ArtifactTemporal.lean',
    'ArtifactSections.lean': 'ArtifactOffsets.lean',
    'ArtifactScan.lean': 'ArtifactSegments.lean',
  }),
};
const targets = [
  '../temporal-json/TemporalProof',
  ...(nested
    ? [
        ...(indexed ? ['../nested/NestedLookup', '../nested/NestedSyntax'] : []),
        '../nested/NestedProof',
      ]
    : [...(indexed ? ['ArtifactCut'] : []), '../sv-frontend/SVEvidence', '../sv-frontend/SVProof']),
  ...(wide && !indexed ? ['ArtifactBoard'] : []),
  ...(banked ? ['ArtifactIndexed'] : []),
  ...(wide ? ['ArtifactDrivers'] : []),
  ...(wires ? ['../sequential-diagram/DiagramProof'] : []),
  'ArtifactCase',
  ...(split ? ['ArtifactSections', 'ArtifactScan', 'ArtifactFields', 'ArtifactPins'] : []),
  'ArtifactProof',
  'ArtifactAudit',
  ...(shared
    ? [
        nested ? '../nested/NestedAudit' : '../sv-frontend/SVAudit',
        '../sequential-diagram/DiagramAudit',
        '../temporal-json/TemporalAudit',
      ]
    : []),
  ...(example ? ['Rejected'] : []),
  ...(probe ? ['IndexedRejected'] : []),
  ...(nestedProbe ? ['../nested/NestedReset'] : []),
  ...(pipeline
    ? checks.pipelineModules(summary.module, fault, lanes).map((name) => '../nested/' + name)
    : []),
];

const dir = mkdtempSync(join(tmpdir(), 'lean-artifact-json-'));
const { path, write, sha, lean, compile, pair, stage } = kernel(dir);
// Only the server can reserve the second workbench slot. CLI replays
// default to one Lean child. Keep the module list and audit order identical.
async function independent(left, right) {
  if (indexed && process.env.SCHEMATIC_AUDIT_JOBS === '2') return pair(left, right);
  for (const name of [...left, ...right]) compile(name);
}
const audits = shared ? {} : undefined;

// Each audit runs in a fresh Lean process against its own files, including
// the correct hints.json. Only this invocation's compiled proofs are reused.
function audit(name, goals, record, inputs) {
  assert.equal(lean([name + '.lean']), expected(goals));
  const hashes = Object.fromEntries(inputs.map((n) => [n, sha(n)]));
  return { goals, axioms: [], receipts: [{ ...record, hashes }] };
}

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

function indexedControls() {
  const checks = [
    'crossed',
    'collision',
    'absent',
    'firstMatch',
    'overlap',
    'repeatedKey',
    'tooDeep',
  ];
  assert.equal(
    lean(['IndexedRejected.lean']),
    expected(checks.map((name) => 'IndexedRejected.' + name)),
  );
  const rejected = [
    'D32 to D31',
    'colliding absent gate',
    'pin on both sides',
    'duplicate key',
    'excess depth',
  ];
  for (const [file, text] of Object.entries({
    ...files,
    'hints.json': hints,
    'wires.json': JSON.stringify(wires),
  })) {
    write(file, text + '\n');
    const board = file === 'diagram.json' || file === 'wires.json';
    assert.match(
      lean(['ArtifactAudit.lean'], 1),
      board ? /but is expected to have type\s+board =/ : /but is expected to have type\s+source =/,
    );
    write(file, text);
    rejected.push('stale ' + file);
  }
  // Rebuild the driver theorem from a changed terminal without JS preflight.
  // The re-read pin must fail implementation even without a stale receipt.
  const altered = JSON.parse(files['diagram.json']);
  const pins = altered.components.find((c) => c.id === 'U17').terminals;
  assert.equal(pins[2], 'D32');
  pins[2] = 'D31';
  write('diagram.json', JSON.stringify(altered));
  write('hints.json', JSON.stringify(wires));
  assert.match(
    lean(['ArtifactDrivers.lean'], 1),
    /\(kernel\) declaration type mismatch[\s\S]*fastDriver frozen\.wires/,
  );
  rejected.push('rewired U17.2');
  write('diagram.json', files['diagram.json']);

  // Test the axiom check with the exact driver statement and the original
  // inputs. Only the proof body in this disposable directory changes.
  const file = 'ArtifactDrivers.lean';
  const honest = load(path(file));
  const start = honest.indexOf('theorem implementation :');
  const end = honest.indexOf(':= by', start);
  assert.ok(start > 0 && end > start);
  write(
    file,
    honest.slice(0, end).replace('theorem implementation', 'axiom implementation') +
      '\nend DiagramProof\n',
  );
  compile('ArtifactDrivers');
  compile('DiagramProof');
  const assumed = lean(['DiagramAudit.lean']);
  for (const goal of ['schematic', 'evidence', 'correct'])
    assert.ok(
      assumed.includes(
        "'DiagramProof." + goal + "' depends on axioms: [DiagramProof.implementation]",
      ),
    );
  rejected.push('assumed driver');
  write(file, honest);
  compile('ArtifactDrivers');
  compile('DiagramProof');
  assert.equal(lean(['DiagramAudit.lean']), expected(diagramGoals));
  write('hints.json', hints);
  assert.equal(lean(['ArtifactAudit.lean']), expected(goals));
  return rejected;
}

try {
  for (const [name, text] of Object.entries(files)) write(name, text);
  const { version, hashes } = stage(import.meta.url, modules, targets, templates);
  for (const module of [...temporalModules, ...chunks]) compile(basename(module));
  await independent(
    dependencies.map((m) => basename(m)),
    ['TemporalProof'],
  );
  // Both existing readers call their hint file hints.json. Keep their inputs
  // separate and reload both in the final independent audit.
  if (wires) {
    write('wires.json', JSON.stringify(wires));
    copyFileSync(path('wires.json'), path('hints.json'));
    await independent(
      [
        ...(wide && !indexed ? ['ArtifactBoard'] : []),
        ...(banked ? ['ArtifactIndexed'] : []),
        ...(wide ? ['ArtifactDrivers'] : []),
        'DiagramProof',
      ],
      split ? ['ArtifactSections', 'ArtifactScan', 'ArtifactFields'] : [],
    );
    if (shared)
      audits['sequential-diagram'] = audit('DiagramAudit', diagramGoals, candidate.diagram, [
        'sequential.json',
        'diagram.json',
        'hints.json',
      ]);
  }
  write('hints.json', hints);
  // ArtifactPins reads the board and DiagramProof. It does not open
  // hints.json, which now belongs exclusively to the HDL reader.
  await independent(
    nested
      ? [...(indexed ? ['NestedLookup', 'NestedSyntax'] : []), 'NestedProof']
      : [...(indexed ? ['ArtifactCut'] : []), 'SVEvidence', 'SVProof'],
    split ? ['ArtifactPins'] : [],
  );
  if (nested) {
    if (shared)
      audits.nested = audit('NestedAudit', nestedGoals, candidate.source, [
        'source.sv',
        'hints.json',
        'parameters.json',
        'instances.json',
        'sequential.json',
      ]);
  } else {
    if (shared)
      audits['sv-frontend'] = audit('SVAudit', sourceGoals, candidate.source, [
        'source.sv',
        'hints.json',
        'parameters.json',
        'sequential.json',
      ]);
  }
  if (shared)
    audits['temporal-json'] = audit('TemporalAudit', temporalGoals, candidate.temporal, [
      'sequential.json',
      'parameters.json',
    ]);
  compile('ArtifactCase');
  compile('ArtifactProof');
  const report = audit('ArtifactAudit', goals, summary, Object.keys(files));
  if (download) checks.replayed(download.cert, hashes, audits, report, lanes);
  const behavior = pipeline
    ? checks.verifyPipeline({ summary, files, compile, write, lean, audit, fault, lanes })
    : undefined;
  const rejected = nestedProbe
    ? nestedControls({ files, hints, wires, path, write, lean, behavior })
    : example
      ? controls()
      : probe
        ? indexedControls()
        : undefined;
  console.log(JSON.stringify({ version, ...report, rejected, hashes, audits, behavior }, null, 2));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
