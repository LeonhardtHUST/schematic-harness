// Linux diagnostic. Each trial sees the same frozen graph,
// chip split and wire hints. No timing code enters an archived proof.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepareDesign } from '../../../packages/hdl/design.js';
import { expected, kernel, temporalModules } from '../temporal-json/kernel.mjs';
import { prepare } from './candidate.mjs';

const [mode, input] = process.argv.slice(2);
const boundary = mode === '--boundary';
const registers = boundary || mode === '--registers';
const boards = ['capture32-indexed', 'capture34-indexed', 'edge34-indexed', 'panel12-indexed'];
if (
  process.argv.length !== (boundary ? 4 : registers ? 3 : 2) ||
  (boundary && !boards.includes(input))
)
  throw Error('Use [--registers | --boundary ' + boards.join('|') + ']');
const drawing = input ?? (registers ? 'capture32-indexed' : 'capture16');
const history = drawing === 'edge34-indexed';
const sample = JSON.parse(
  readFileSync(
    new URL('../../../docs/evidence/hdl/design/' + drawing + '.design.json', import.meta.url),
    'utf8',
  ),
);
const { spec } = sample;
const { files } = prepareDesign(spec);
const { wires } = prepare(files, spec.top, spec.params);
const modules = [
  ...temporalModules,
  '../physical/Encoded',
  '../physical/PinLogic',
  '../scaled/ConeIndex',
  '../scaled/ConeLookup',
  '../sequential-diagram/Diagram',
  '../sequential-diagram/Extract',
  '../sequential-diagram/ReadDiagram',
  'ArtifactChunks',
  ...(registers ? ['../scaled/ConeSchedule', 'ArtifactIndexed'] : ['ArtifactBoard']),
  ...(history ? ['../scaled/ConeTheory', '../nested/IndexedOutputs', '../nested/Pipeline'] : []),
];
const dir = mkdtempSync(join(tmpdir(), 'lean-driver-profile-'));
const { build, compile, lean, write, sha, path } = kernel(dir);
const read = (name) => readFileSync(path(name), 'utf8');

function driverTrials() {
  const classic = read('ArtifactDrivers.lean');
  const indexed = read('ArtifactIndexed.lean');
  const header = classic
    .slice(0, classic.indexOf('def targets :='))
    .replace('import ArtifactBoard', 'import ArtifactBoard\nimport ConeLookup\nopen Pins (Pairs)');
  const statement = (s) =>
    s.slice(
      s.indexOf('theorem implementation :'),
      s.indexOf(':= by', s.indexOf('theorem implementation :')),
    );
  assert.equal(statement(classic), statement(indexed));
  const body = (code) => header + code.slice(code.indexOf('def targets :='));
  return [
    ['classic', body(classic)],
    ['indexed', body(indexed)],
  ];
}

// Compile the generic splitting lemma once. Register 65 exercises the
// spare channel in the last package in all four variants.
function registerTrials() {
  const src = read('ArtifactDrivers.lean');
  const decl = src.indexOf('open Diagram HDL SV Lean');
  const cut = src.indexOf('  apply Bank.halves');
  const end = src.indexOf('end DiagramProof');
  assert.ok(0 < decl && decl < cut && cut < end);
  write('Bank.lean', src.slice(0, decl));
  compile('Bank');
  // The two four-way trials differ only in the proved wire lookup.
  const indexed = src.slice(cut, end);
  const quarters = indexed.replace('    rw [← Bank.indexedEq]\n', '');
  assert.notEqual(quarters, indexed);
  const trial = (proof) => 'import Bank\n' + src.slice(decl, cut) + proof + 'end DiagramProof\n';
  return [
    ['direct', trial('  artifactEq\n')],
    [
      'halves',
      trial(
        '  apply Bank.halves (frozen.graph.1.2.1.length / 4)\n  · rfl\n  · artifactEq\n  artifactEq\n',
      ),
    ],
    ['quarters', trial(quarters)],
    ['indexed', trial(indexed)],
  ];
}

try {
  for (const [file, text] of Object.entries(files)) {
    write(file, text);
    assert.equal(sha(file), sample.binding.hashes[file]);
  }
  write('hints.json', JSON.stringify(wires));
  assert.equal(sha('hints.json'), sample.proofs[1].record.hashes['hints.json']);
  const checker = boundary ? 'BankBoundary' : 'BankAudit';
  const { version, hashes: templates } = build(
    import.meta.url,
    modules,
    registers
      ? ['ArtifactDrivers', 'DiagramProof', checker, ...(history ? ['EdgeHistory'] : [])]
      : ['ArtifactDrivers', 'ArtifactIndexed'],
    registers
      ? { 'ArtifactDrivers.lean': 'ArtifactBanks.lean', 'DiagramProof.lean': 'ArtifactLayout.lean' }
      : {},
  );
  let audit;
  if (registers) {
    compile('ArtifactDrivers');
    compile('DiagramProof');
    const goals = boundary
      ? [
          'DiagramProof.implementation',
          'DiagramProof.channels',
          'DiagramProof.schematic',
          'DiagramProof.correct',
          'BankBoundary.lastChannel',
          'BankBoundary.omitted',
          'BankBoundary.missingPackage',
        ]
      : [
          'Bank.join',
          'Bank.halves',
          'DiagramProof.channels',
          'DiagramProof.schematic',
          'BankAudit.spare',
        ];
    assert.equal(lean([checker + '.lean']), expected(goals));
    if (history) {
      const behavior = [
        'EdgeHistory.one',
        'EdgeHistory.traces',
        'EdgeHistory.pins',
        'EdgeHistory.wiring',
        'EdgeHistory.correct',
        'EdgeHistory.outputs',
        'EdgeHistory.crossed',
        'EdgeHistory.rejectsBypass',
      ];
      assert.equal(lean(['EdgeHistory.lean']), expected(behavior));
      goals.push(...behavior);
    }
    audit = { goals, axioms: [] };
  }
  const theorem = registers ? 'channels' : 'implementation';
  const variants = boundary ? [] : registers ? registerTrials() : driverTrials();
  const samples = [];
  for (const [name, code] of [...variants, ...variants.toReversed()]) {
    const meter = (label) =>
      'run_cmd do IO.eprintln ("' + label + ' " ++ toString (← IO.getNumHeartbeats))\n';
    const declaration = 'theorem ' + theorem + ' :';
    const body = code
      .replace(declaration, meter('start') + declaration)
      .replace('end DiagramProof', meter('end') + 'end DiagramProof');
    write('Sample.lean', body + '\n#print axioms DiagramProof.' + theorem + '\n');
    const args = ['-j', '1', '-s', '65536', '-M', '1536', '-o', 'Sample.olean', 'Sample.lean'];
    const result = spawnSync(
      '/usr/bin/time',
      [
        '-q',
        '-o',
        'sample.time',
        '-f',
        '%e %U %S %M',
        process.env.SCHEMATIC_LEAN || 'lean',
        ...args,
      ],
      { cwd: dir, encoding: 'utf8', env: { ...process.env, LEAN_PATH: dir }, timeout: 180000 },
    );
    if (result.error) throw result.error;
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.equal(
      result.stdout.trim(),
      "'DiagramProof." + theorem + "' does not depend on any axioms",
    );
    const [, a, b] = /^start (\d+)\nend (\d+)$/.exec(result.stderr.trim());
    const [seconds, user, system, peakKiB] = read('sample.time').trim().split(' ').map(Number);
    samples.push({
      name,
      seconds,
      user,
      system,
      peakKiB,
      start: Number(a),
      end: Number(b),
      heartbeats: b - a,
    });
  }
  const hashes = { ...sample.binding.hashes, 'hints.json': sha('hints.json') };
  console.log(JSON.stringify({ version, hashes, templates, samples, audit }, null, 2));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
