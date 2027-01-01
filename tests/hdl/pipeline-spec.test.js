import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  bypassFixture,
  crossedFixture,
  earlyFixture,
  nestedFixture,
  resetFixture,
  rotatedFixture,
  selectedFixture,
  pipelineInput,
  replayed,
} from '../../formal/lean/nested/pipeline.mjs';
import {
  artifactGoals,
  diagramGoals,
  nestedGoals,
  sourceGoals,
  temporalGoals,
} from '../../packages/hdl/design-binding.js';

const evidence = (file) =>
  fileURLToPath(new URL('../../docs/evidence/hdl/' + file, import.meta.url));
const read = (name) => JSON.parse(readFileSync(evidence('nested/' + name + '.json')));
const board = (name) => evidence('design/' + name + '-indexed.design.json');
const hash = (text) => createHash('sha256').update(text).digest('hex');
const modules = [
  'nested',
  'artifact-json',
  'sequential-diagram',
  'scaled',
  'temporal-json',
  'sv-frontend',
  'composition',
  'frontend',
  'physical',
  'sequential',
  '.',
];
const pipelineGoals = [
  'Pipeline.seeded',
  'Pipeline.one',
  'Pipeline.traces',
  'PipelineCase.pins',
  'PipelineCase.wiring',
  'PipelineCase.correct',
  'Pipeline.response',
  'PipelineCase.taps',
  'PipelineCase.outputs',
  'Pipeline.independent',
  'PipelineCase.separation',
  'PipelineAudit.binding',
];
const captureGoals = [
  'Pipeline.seeded',
  'Capture.one',
  'Capture.traces',
  'CaptureCase.pins',
  'CaptureCase.wiring',
  'CaptureCase.correct',
  'Capture.response',
  'CaptureCase.outputs',
  'Capture.independent',
  'CaptureCase.separation',
  'CaptureAudit.binding',
];
const laneGoals = [
  'Pipeline.seeded',
  'PipelineLanes.one',
  'PipelineLanes.traces',
  'LaneCase.pins',
  'LaneCase.requestValid',
  'LaneCase.wiring',
  'LaneCase.correct',
  'LaneAudit.binding',
];
function verify(record, input, lanes) {
  assert.match(record.version, /^Lean \(version 4\.8\.0,/);
  for (const [name, digest] of Object.entries(record.hashes)) {
    const file = modules
      .map((dir) => new URL('../../formal/lean/' + dir + '/' + name, import.meta.url))
      .find((f) => existsSync(f));
    assert.ok(file, name);
    assert.equal(hash(readFileSync(file)), digest, name);
  }
  const { files, hints, wires, source, diagram, temporal, summary } = input;
  function audit(report, expected, goals, parts) {
    assert.deepEqual(report.axioms, []);
    assert.deepEqual(report.goals, goals);
    const hashes = Object.fromEntries(
      Object.entries(parts).map(([key, text]) => [key, hash(text)]),
    );
    assert.deepEqual(report.receipts, [{ ...expected, hashes }]);
  }
  const { 'diagram.json': sheet, ...rest } = files;
  audit(record, summary, artifactGoals, files);
  const capture = ['capture', 'edge_capture'].includes(summary.module);
  const nested = Object.hasOwn(files, 'instances.json');
  audit(
    record.audits[nested ? 'nested' : 'sv-frontend'],
    source,
    nested ? nestedGoals : sourceGoals,
    { ...rest, 'hints.json': hints },
  );
  const ir = { 'sequential.json': files['sequential.json'] };
  audit(record.audits['sequential-diagram'], diagram, diagramGoals, {
    ...ir,
    'diagram.json': sheet,
    'hints.json': JSON.stringify(wires),
  });
  audit(record.audits['temporal-json'], temporal, temporalGoals, {
    ...ir,
    'parameters.json': files['parameters.json'],
  });
  for (const name of [
    'ArtifactAudit',
    'DiagramAudit',
    'TemporalAudit',
    nested ? 'NestedAudit' : 'SVAudit',
    'ArtifactIndexed',
    'ParseStep',
    'Pipeline',
  ])
    assert.ok(record.hashes[name + '.lean'], 'missing ' + name);
  assert.ok(
    record.hashes[lanes ? 'PipelineLanes.lean' : capture ? 'Capture.lean' : 'PipelineLatency.lean'],
  );
  if (record.behavior.status === 'PROVED' || summary.module !== 'rack')
    assert.ok(record.hashes['TraceCase.lean']);
  if (record.behavior.status === 'PROVED') {
    const prefix = lanes ? 'Lane' : capture ? 'Capture' : 'Pipeline';
    for (const name of ['Case.lean', 'Audit.lean']) assert.ok(record.hashes[prefix + name]);
    const contract = lanes?.plan ?? { model: summary.module, width: summary.parameters.W };
    audit(record.behavior, contract, lanes ? laneGoals : capture ? captureGoals : pipelineGoals, {
      ...files,
      'pipeline.json': lanes?.raw ?? JSON.stringify(contract),
    });
  }
}

for (const [model, widths] of [
  ['toggle', [128, 132]],
  ['duo', [64, 66]],
  ['tower', [8, 16, 24, 32, 33]],
  ['rack', [4, 8, 12, 16]],
  ['panel', [3, 12]],
  ['capture', [16, 24, 32, 34]],
  ['edge_capture', [34]],
])
  for (const width of widths) {
    const key = (model === 'edge_capture' ? 'edge' : model) + width;
    test(
      key + ' binds the independent recurrence to the workbench download and board',
      async () => {
        const { candidate, cert } = await pipelineInput([board(key), model, 'W=' + width]);
        const result = read(key + '-proof');
        assert.equal(result.behavior.status, 'PROVED');
        verify(result, candidate);
        replayed(cert, result.hashes, result.audits, result);
      },
    );
  }

for (const [name, make, routes] of [
  ['rotated', rotatedFixture, [0, 2, 3, 1, 4, 5, 6, 7]],
  ['selected', selectedFixture, [0, { select: 5, yes: 3, no: 1 }, 2, 3, 4, 5, 6, 7]],
]) {
  test(name + ' matches the requested lanes and violates an unmodified tower', async () => {
    const key = name + '8';
    const intent = evidence('nested/' + key + '.lanes.json');
    const { candidate, cert, lanes } = await pipelineInput([
      board(key),
      'tower',
      'W=8',
      '--lanes',
      intent,
    ]);
    assert.deepEqual(lanes.plan, { model: 'tower', width: 8, lanes: routes });
    assert.equal(lanes.raw, readFileSync(intent, 'utf8'));
    assert.deepEqual(candidate.files, make().files);
    const result = read(key + '-proof');
    const straight = read('tower8-' + name);
    assert.equal(result.behavior.status, 'PROVED');
    assert.equal(straight.behavior.status, 'REFUTED');
    assert.deepEqual(result.behavior.rejected, [
      'stale lane request',
      name === 'rotated' ? 'wrong input lane' : 'wrong selector',
    ]);
    assert.deepEqual(result.receipts, straight.receipts);
    verify(result, candidate, lanes);
    replayed(cert, result.hashes, result.audits, result, lanes);
    assert.throws(() => replayed(cert, result.hashes, result.audits, result));
  });
}

test('a lane request has a fixed model, matching width and one bounded choice per bit', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lane-request-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'plan.json');
  const base = [board('tower8'), 'tower', 'W=8'];
  const args = [...base, '--lanes', path];
  const plan = read('selected8.lanes');
  for (const change of [
    (p) => (p.model = 'rack'),
    (p) => p.width++,
    (p) => p.lanes.pop(),
    (p) => (p.extra = 1),
    (p) => (p.lanes[0] = 8),
    (p) => (p.lanes[0] = -1),
    (p) => (p.lanes[0] = 2.5),
    (p) => (p.lanes[1].select = 8),
    (p) => (p.lanes[1].yes = null),
    (p) => delete p.lanes[1].no,
    (p) => (p.lanes[1].extra = 0),
  ]) {
    const altered = structuredClone(plan);
    change(altered);
    writeFileSync(path, JSON.stringify(altered));
    await assert.rejects(pipelineInput(args), /tower lane/);
  }
  writeFileSync(path, '{"width":8,' + JSON.stringify(plan).slice(1));
  await assert.rejects(pipelineInput(args), /JSON/);
  for (const invalid of [
    [...base, path],
    [...base, '--lanes'],
    [...args, 'extra'],
    [board('rack8'), 'rack', 'W=8', '--lanes', path],
  ])
    await assert.rejects(pipelineInput(invalid), /Expected FILE/);
});

test('the five-level example independently proves the recurrence and detects all thirteen edits', () => {
  const panel = read('panel-proof');
  assert.equal(panel.behavior.status, 'PROVED');
  assert.ok(panel.hashes['NestedReset.lean']);
  verify(panel, nestedFixture());
  assert.deepEqual(panel.rejected, [
    'stale source',
    'wrong override',
    'repeated private path',
    'aliased state',
    'clock binding',
    'default width',
    'cross-layer clock',
    'inherited wrong width',
    'last reset bit',
    'stale wires',
    'rewired U29.2',
    'swapped leaf witness',
    'weakened binding',
  ]);
});

test('a valid board with a bypass has a valid conversion proof and an observable counterexample', () => {
  const negative = read('rack4-bypass');
  const candidate = bypassFixture();
  assert.ok(candidate.files['source.sv'].includes('last (.clk(clk), .rst_n(rst_n), .data(data)'));
  verify(negative, candidate);
  assert.ok(negative.hashes['PipelineBypass.lean']);
  assert.deepEqual(negative.behavior, {
    status: 'REFUTED',
    goals: [
      'pins',
      'wiring',
      'firstStep',
      'sameOutput',
      'actual',
      'required',
      'fast',
      'slow',
      'different',
      'rejected',
      'initial',
      'eighth',
      'late',
    ].map((n) => 'PipelineBypass.' + n),
    axioms: [],
    model: 'rack',
    width: 4,
    offset: 16,
    data: '1000',
    outputs: ['0000', '0000', '0000', '1000', '1000', '1000', '1000', '0000'],
    expected: [...Array(7).fill('0000'), '1000'],
  });
});

test('the five-level crossed board violates per-bit isolation on both source and pins', () => {
  const fault = read('panel4-crossed');
  const candidate = crossedFixture();
  assert.equal(candidate.summary.registers, 65);
  assert.equal(candidate.summary.components, 50);
  assert.match(candidate.files['source.sv'], /main .*\.data\(aux\).*\.out\(out\)/);
  assert.match(candidate.files['source.sv'], /fixed .*\.data\(data\).*\.out\(check\)/);
  verify(fault, candidate);
  assert.ok(fault.hashes['PipelineCrossed.lean']);
  assert.deepEqual(fault.behavior, {
    status: 'REFUTED',
    goals: ['pins', 'wiring', 'traces', 'first', 'hidden', 'quiet', 'active', 'rejected'].map(
      (n) => 'PipelineCrossed.' + n,
    ),
    axioms: [],
    model: 'panel',
    width: 4,
    changed: 'aux_0',
    observed: 'out_3',
    quiet: Array(8).fill(false),
    active: [...Array(7).fill(false), true],
  });
});

for (const [name, fixture, components] of [
  ['rotated', rotatedFixture, 24],
  ['selected', selectedFixture, 28],
])
  test('the ' + name + ' tower violates output isolation on rise four', () => {
    const fault = read('tower8-' + name);
    const candidate = fixture();
    assert.equal(candidate.summary.registers, 32);
    assert.equal(candidate.summary.components, components);
    verify(fault, candidate);
    assert.ok(fault.hashes['PipelineSegment.lean']);
    assert.deepEqual(fault.behavior, {
      status: 'REFUTED',
      goals: ['pins', 'traces', 'first', 'hidden', 'quiet', 'active', 'rejected'].map(
        (n) => 'PipelineSegment.' + n,
      ),
      axioms: [],
      model: 'tower',
      width: 8,
      held: 'data_4',
      changed: 'data_5',
      observed: 'out_6',
      quiet: Array(4).fill(false),
      active: [false, false, false, true],
    });
  });

test('a recomputed 34-bit board fails the first enabled read after the wrong asynchronous reset', () => {
  const fault = read('capture34-reset');
  const candidate = resetFixture();
  assert.ok(candidate.files['source.sv'].includes("stage <= '0"));
  verify(fault, candidate);
  assert.ok(fault.hashes['CaptureFault.lean']);
  assert.deepEqual(fault.behavior, {
    status: 'REFUTED',
    goals: ['pins', 'hidden', 'internal', 'wrong', 'wanted', 'rejected', 'binding'].map(
      (n) => 'CaptureFault.' + n,
    ),
    axioms: [],
    model: 'capture',
    width: 34,
    offset: 33,
    actual: 0,
    expected: 1,
  });
});

test('a 100-package board exposes the current change instead of the previous one', () => {
  const fault = read('edge34-early');
  const candidate = earlyFixture();
  assert.ok(candidate.files['source.sv'].includes('previous <= tag ^ en;'));
  assert.equal(candidate.summary.components, 100);
  assert.equal(candidate.source.gates, 274);
  verify(fault, candidate);
  assert.ok(fault.hashes['CaptureFault.lean']);
  assert.deepEqual(fault.behavior, {
    status: 'REFUTED',
    goals: ['pins', 'hidden', 'internal', 'wrong', 'wanted', 'rejected', 'binding'].map(
      (n) => 'CaptureFault.' + n,
    ),
    axioms: [],
    model: 'edge_capture',
    width: 34,
    offset: 36,
    actual: 1,
    expected: 0,
  });
});

test('a stale width, board, revision, proof or unrecognized module cannot select the contract', async (t) => {
  await assert.rejects(
    pipelineInput([evidence('design/capture16.design.json'), 'capture', 'W=16']),
    /shared indexed/,
  );
  for (const [key, name] of [
    ['capture34', 'edge_capture'],
    ['edge34', 'capture'],
  ])
    await assert.rejects(pipelineInput([board(key), name, 'W=34']), /matching pipeline/);
  const file = board('tower8');
  for (const [top, width] of [
    ['rack', 'W=8'],
    ['tower', 'W=9'],
    ['tower', 'W=08'],
    ['../rack', 'W=8'],
  ])
    await assert.rejects(pipelineInput([file, top, width]), /Expected/);
  const { cert } = await pipelineInput([file, 'tower', 'W=8']);
  const result = read('tower8-proof');
  const temp = mkdtempSync(join(tmpdir(), 'pipeline-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const path = join(temp, 'edited.json');
  const verifyInput = () => pipelineInput([path, 'tower', 'W=8']);
  for (const change of [
    (c) => (c.status = 'REFUTED'),
    (c) => (c.binding.extra = 'claim'),
    (c) => (c.proofs[0].extraProof = true),
    (c) => (c.spec.source += ' '),
    (c) => c.proofs[0].record.tokens--,
    (c) => (c.proofs[0].record.hashes['hints.json'] = 'c'.repeat(64)),
    (c) => (c.proofs[1].record.hashes['hints.json'] = 'd'.repeat(64)),
    (c) => (c.binding.hashes['unused.json'] = 'e'.repeat(64)),
    (c) => c.diagram.components.pop(),
    (c) => c.proofs[0].axioms.push('assumed'),
    (c) => c.proofs.pop(),
    (c) => (c.binding.document = { revision: 2 }),
  ]) {
    const copy = structuredClone(cert);
    change(copy);
    writeFileSync(path, JSON.stringify(copy));
    await assert.rejects(verifyInput);
  }
  writeFileSync(path, '{"spec":null,' + JSON.stringify(cert).slice(1));
  await assert.rejects(verifyInput, /Invalid or oversized JSON document/);
  for (const change of [
    (r) => (r.hashes['PipelineBogus.lean'] = '0'.repeat(64)),
    (r) => delete r.hashes['TraceCase.lean'],
    (r) => (r.hashes['CaptureCase.lean'] = 'a'.repeat(64)),
    (r) => (r.hashes['NestedSyntax.lean'] = '0'.repeat(64)),
    (r) => r.audits.nested.receipts[0].paths.pop(),
    (r) => r.goals.pop(),
  ]) {
    const copy = structuredClone(result);
    change(copy);
    assert.throws(() => replayed(cert, copy.hashes, copy.audits, copy));
  }
});
