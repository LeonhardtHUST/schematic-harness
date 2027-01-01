import assert from 'node:assert/strict';
import { parseUniqueJson } from '../../../packages/core/json-text.js';
import { designFormat } from '../../../packages/hdl/design-binding.js';
import { boundDesignFiles, prepareDesign } from '../../../packages/hdl/design.js';
import { prepare } from '../artifact-json/candidate.mjs';
import { load } from '../temporal-json/candidate.mjs';
import { expected } from '../temporal-json/kernel.mjs';

const goals = [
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

function isCapture(model) {
  return model === 'capture' || model === 'edge_capture';
}

function designKind(model) {
  return isCapture(model) || model === 'toggle' ? 'sequential' : 'composition';
}

export function pipelineModules(model, fault, lanes) {
  if (lanes) return ['Pipeline', 'PipelineLanes', 'TraceCase', 'LaneCase', 'LaneAudit'];
  const capture = isCapture(model);
  const base = ['Pipeline', capture ? 'Capture' : 'PipelineLatency'];
  if (fault === 'rotated' || fault === 'selected') return [...base, 'TraceCase', 'PipelineSegment'];
  if (fault === 'crossed') return [...base, 'TraceCase', 'PipelineCrossed'];
  if (fault) return capture ? [...base, 'TraceCase', 'CaptureFault'] : [...base, 'PipelineBypass'];
  return [
    ...base,
    'TraceCase',
    ...(capture ? ['CaptureCase', 'CaptureAudit'] : ['PipelineCase', 'PipelineAudit']),
  ];
}

function fixture(top, width, source) {
  const kind = designKind(top);
  const params = ['W=' + width];
  return prepare(prepareDesign({ kind, mode: 'packages', source, top, params }).files, top, params);
}

function file(name) {
  return load(new URL('../../../docs/evidence/hdl/' + name + '.sv', import.meta.url));
}

export function earlyFixture() {
  return fixture(
    'edge_capture',
    34,
    file('design/edge').replace('previous <= changed;', 'previous <= tag ^ en;'),
  );
}

export function resetFixture() {
  return fixture('capture', 34, file('registers/capture').replace("stage <= '1", "stage <= '0"));
}

function rack() {
  return file('nested/tower') + file('nested/rack');
}

export function bypassFixture() {
  return fixture('rack', 4, rack().replace('.data(link)', '.data(data)'));
}

// Both faults keep the eight external lanes. Repeating a three-cycle
// permutation in four stages still leaves a visible error at the output.
export function rotatedFixture() {
  const source = file('nested/tower')
    .replace(
      '  always_ff',
      `  logic [0:N-1] rot;
  assign rot[0] = d[0];
  assign rot[1:2] = d[2:3];
  assign rot[3] = d[1];
  assign rot[4:N-1] = d[4:N-1];
  always_ff`,
    )
    .replace('q <= d ^ q;', 'q <= rot ^ q;');
  return fixture('tower', 8, source);
}

export function selectedFixture() {
  const source = file('nested/tower')
    .replace('d, output', 'd, input logic [N-1:0] sel, output')
    .replace('x, output', 'x, input logic [HI:0] sel, output')
    .replaceAll('.x(', '.sel(data), .x(')
    .replaceAll('.d(', '.sel(sel), .d(')
    .replace(
      '  always_ff',
      `  logic [0:N-1] picked;
  assign picked[0] = d[0];
  assign picked[1] = sel[5] ? d[3] : d[1];
  assign picked[2:N-1] = d[2:N-1];
  always_ff`,
    )
    .replace('q <= d ^ q;', 'q <= picked ^ q;');
  return fixture('tower', 8, source);
}

export function nestedFixture() {
  return fixture('panel', 3, rack() + file('nested/panel'));
}

export function crossedFixture() {
  const panel = file('nested/panel')
    .replace('.data(data), .out(out)', '.data(aux), .out(out)')
    .replace('.data(aux), .out(check)', '.data(data), .out(check)');
  return fixture('panel', 4, rack() + panel);
}

function readLanes(file, width) {
  const raw = load(file);
  const plan = parseUniqueJson(raw);
  const bit = (n) => Number.isSafeInteger(n) && n >= 0 && n < width;
  const lane = (l) =>
    bit(l) ||
    (l &&
      typeof l === 'object' &&
      Object.keys(l).length === 3 &&
      bit(l.select) &&
      bit(l.yes) &&
      bit(l.no));
  if (
    plan?.model !== 'tower' ||
    plan.width !== width ||
    Object.keys(plan).length !== 3 ||
    !Array.isArray(plan.lanes) ||
    plan.lanes.length !== width ||
    !plan.lanes.every(lane)
  )
    throw Error('Expected one in-range input or selection per tower lane');
  return { raw, plan };
}

// Select the contract separately from the downloaded board. Neither user
// strings nor HDL text are interpreted as Lean source or template names.
export async function pipelineInput(args) {
  const [file, model, param, flag, mapping] = args;
  const withLanes = args.length === 5 && model === 'tower' && flag === '--lanes';
  if (
    (args.length !== 3 && !withLanes) ||
    !['toggle', 'duo', 'tower', 'rack', 'panel', 'capture', 'edge_capture'].includes(model) ||
    !/^W=[1-9][0-9]{0,2}$/.test(param)
  )
    throw Error(
      'Expected FILE.design.json toggle|duo|tower|rack|panel|capture|edge_capture W=WIDTH',
    );
  const lanes = withLanes ? readLanes(mapping, Number(param.slice(2))) : undefined;
  const cert = parseUniqueJson(load(file), 1_000_000);
  const spec = cert?.spec;
  if (
    cert?.format !== designFormat ||
    !cert.diagram ||
    spec?.kind !== designKind(model) ||
    spec.top !== model ||
    !Array.isArray(spec.params) ||
    spec.params.length !== 1 ||
    spec.params[0] !== param
  )
    throw Error('Expected matching pipeline and width');
  const files = await boundDesignFiles(cert);
  if (!cert.proofs.every((proof) => proof.modules['IndexedOutputs.lean']))
    throw Error('Expected a shared indexed workbench certificate');
  return { candidate: prepare(files, model, spec.params), cert, lanes };
}

export function replayed(cert, hashes, audits, joint, lanes) {
  const base = { ...hashes };
  for (const name of pipelineModules(cert.spec.top, undefined, lanes)) {
    assert.ok(base[name + '.lean'], 'missing contract module ' + name);
    delete base[name + '.lean'];
  }
  for (const { suite, modules, goals, axioms, record } of cert.proofs) {
    assert.deepEqual(modules, base, 'pipeline module list differs');
    const result = suite === 'artifact-json' ? joint : audits[suite];
    assert.deepEqual(result.goals, goals);
    assert.deepEqual(result.axioms, axioms);
    assert.deepEqual(result.receipts, [record], 'pipeline receipt differs');
  }
}

// These negative probes have fixed stimuli and interfaces in their Lean
// theorems. Compare the whole compact #eval line before issuing a receipt.
const faultContracts = new Map([
  ['reset', ['capture', 34]],
  ['early', ['edge_capture', 34]],
  ['rotated', ['tower', 8]],
  ['selected', ['tower', 8]],
  ['crossed', ['panel', 4]],
  ['bypass', ['rack', 4]],
]);

function rackTrace(stages, data) {
  const input = Number.parseInt(data, 2);
  let state = Array(stages).fill(0);
  return Array.from({ length: 8 }, () => {
    // All stages sample the previous state on the same rising edge.
    state = state.map((value, i) => value ^ (i ? state[i - 1] : input));
    return state.at(-1).toString(2).padStart(data.length, '0');
  });
}

export function verifyPipeline({ summary, files, compile, write, lean, audit, fault, lanes }) {
  const capture = isCapture(summary.module);
  const modules = pipelineModules(summary.module, fault, lanes);
  const checker = modules.pop();
  const contract = lanes?.plan ?? { model: summary.module, width: summary.parameters.W };
  if (fault) assert.deepEqual([contract.model, contract.width], faultContracts.get(fault));
  const text = lanes?.raw ?? JSON.stringify(contract);
  if (!fault || capture) write('pipeline.json', text);
  for (const module of modules) compile(module);
  if (fault) {
    const [trace, ...axioms] = lean([checker + '.lean']).split('\n');
    if (capture) {
      const names = ['pins', 'hidden', 'internal', 'wrong', 'wanted', 'rejected', 'binding'].map(
        (n) => 'CaptureFault.' + n,
      );
      assert.equal(axioms.join('\n'), expected(names));
      const early = fault === 'early';
      const offset = early ? contract.width + 2 : contract.width - 1;
      const actual = Number(early);
      const required = Number(!early);
      assert.equal(trace, JSON.stringify([contract.width, offset, actual, required]));
      return {
        status: 'REFUTED',
        goals: names,
        axioms: [],
        ...contract,
        offset,
        actual,
        expected: required,
      };
    }
    if (checker === 'PipelineSegment' || checker === 'PipelineCrossed') {
      const segment = checker === 'PipelineSegment';
      const names = [
        'pins',
        ...(segment ? [] : ['wiring']),
        'traces',
        'first',
        'hidden',
        'quiet',
        'active',
        'rejected',
      ].map((n) => checker + '.' + n);
      assert.equal(axioms.join('\n'), expected(names));
      const ports = segment ? ['data_5', 'out_6'] : ['aux_0', 'out_3'];
      const [changed, observed] = ports;
      const held = 'data_4';
      const quiet = Array(segment ? 4 : 8).fill(false);
      const active = quiet.with(-1, true);
      const traces = [quiet, active];
      assert.equal(trace, JSON.stringify([ports, segment ? [traces, held] : traces]));
      return {
        status: 'REFUTED',
        goals: names,
        axioms: [],
        ...contract,
        changed,
        observed,
        ...(segment ? { held } : {}),
        quiet,
        active,
      };
    }
    const names = [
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
    ].map((n) => 'PipelineBypass.' + n);
    assert.equal(axioms.join('\n'), expected(names));
    const data = '1000';
    const outputs = rackTrace(4, data);
    const required = rackTrace(8, data);
    assert.equal(trace, JSON.stringify([[data], outputs, required]));
    return {
      status: 'REFUTED',
      goals: names,
      axioms: [],
      ...contract,
      offset: 16,
      data,
      outputs,
      expected: required,
    };
  }
  const result = audit(checker, lanes ? laneGoals : capture ? captureGoals : goals, contract, [
    ...Object.keys(files),
    'pipeline.json',
  ]);
  // An audit bound only to the controller's filename could be reused for
  // an unrelated board. Re-read a different request in a fresh process.
  write(
    'pipeline.json',
    lanes ? text + ' ' : JSON.stringify({ ...contract, width: contract.width + 1 }),
  );
  assert.match(lean([checker + '.lean'], 1), /type mismatch[\s\S]*request =/);
  if (lanes && contract.width > 1) {
    // Keep the width in range. The same decoded machine must reject a
    // different wire or selector at the equation check, before auditing.
    const { width, lanes: rows } = contract;
    const i = Math.max(
      0,
      rows.findIndex((row, index) => row !== index),
    );
    const row = rows[i];
    const next = (bit) => (bit + 1) % width;
    const replacement = typeof row === 'number' ? next(row) : { ...row, select: next(row.select) };
    write('pipeline.json', JSON.stringify({ ...contract, lanes: rows.with(i, replacement) }));
    assert.match(
      lean(['LaneCase.lean'], 1),
      /\(kernel\) declaration type mismatch[\s\S]*drive gates[\s\S]*routes request/,
    );
    result.rejected = [
      'stale lane request',
      typeof row === 'number' ? 'wrong input lane' : 'wrong selector',
    ];
  }
  write('pipeline.json', text);
  return { status: 'PROVED', ...result };
}
