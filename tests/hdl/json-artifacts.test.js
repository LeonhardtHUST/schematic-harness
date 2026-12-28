import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { input, prepare } from '../../formal/lean/artifact-json/candidate.mjs';
import { prepareDesign } from '../../packages/hdl/design.js';

const read = (file) => readFileSync(new URL('../../' + file, import.meta.url), 'utf8');
const evidence = (file) => read('docs/evidence/hdl/' + file);
const digest = (text) => createHash('sha256').update(text).digest('hex');
const receipt = (name) => JSON.parse(evidence('artifact-json/' + name + '.json'));
const tower = {
  source: evidence('nested/tower.sv'),
  top: 'tower',
  params: ['W=2'],
  kind: 'composition',
  mode: 'packages',
};
const { files } = prepareDesign(tower);
const capture = {
  source: evidence('registers/capture.sv'),
  top: 'capture',
  params: ['W=1'],
  kind: 'sequential',
  mode: 'gates',
};
const pipeline = {
  ...tower,
  source: evidence('composition/pipeline.sv'),
  top: 'pipeline',
  mode: 'ir',
};

function alternateTable(text) {
  const reverse = (obj) => Object.fromEntries(Object.entries(obj).reverse());
  const rows = JSON.parse(text).map((r) => reverse({ ...r, connections: reverse(r.connections) }));
  return (
    JSON.stringify(rows, null, 2).replaceAll('"path":', '"\\u0070ath":').replaceAll('\n', '\r\n') +
    '\r\n'
  );
}

test('kernel replay links checked instance and pin text to the same source and temporal machine', () => {
  const base = receipt('report');
  assert.deepEqual(base.rejected, [
    'duplicate key',
    'escaped key alias',
    'missing field',
    'trailing input',
    'repeated path',
    'changed inner clock',
    'unknown diagram field',
    'repeated pin',
    'wire swap',
    'stale instances.json',
    'stale diagram.json',
  ]);
  assert.equal(base.goals.length, 16);
  for (const goal of [
    'Artifact.exactDecode',
    'Artifact.unique',
    'Artifact.wires',
    'Artifact.histories',
    'Artifact.traces',
    'ArtifactProof.instanceTable',
    'ArtifactProof.sheetPins',
    'ArtifactProof.decoded',
    'ArtifactProof.correct',
    'ArtifactAudit.binding',
  ])
    assert.ok(base.goals.includes(goal));
  for (const [name, spec, mode] of [
    ['report', tower, 'Joint'],
    ['capture', capture, 'Sheet'],
    ['capture8', { ...capture, params: ['W=8'], mode: 'packages' }, 'Sheet'],
    ['capture16', { ...capture, params: ['W=16'], mode: 'packages' }, 'Sheet'],
    ['pipeline', pipeline, 'Table'],
    ['cli', { ...pipeline, mode: 'packages' }, 'Joint'],
  ]) {
    const report = receipt(name);
    const { files: current, preview } = prepareDesign(spec);
    if (name === 'pipeline') current['instances.json'] = alternateTable(current['instances.json']);
    if (name === 'cli') {
      for (const file of ['sequential.json', 'instances.json', 'parameters.json'])
        current[file] = JSON.stringify(JSON.parse(current[file]), null, 2) + '\n';
    }
    assert.deepEqual(report.axioms, []);
    assert.equal(report.version, base.version);
    assert.deepEqual(report.goals, base.goals);
    const hashes = Object.fromEntries(Object.entries(current).map(([k, s]) => [k, digest(s)]));
    assert.deepEqual(report.receipts, [
      {
        module: spec.top,
        parameters: JSON.parse(current['parameters.json']),
        paths: preview.instances?.map((i) => i.path) ?? [],
        registers: preview.registers,
        components: preview.diagram?.components.length ?? 0,
        hashes,
      },
    ]);
    assert.ok(report.hashes[mode + 'Case.lean']);
    if (mode === 'Sheet') {
      assert.ok(report.hashes[name === 'capture' ? 'SVEvidence.lean' : 'ArtifactSource.lean']);
      assert.ok(report.hashes['SVProof.lean']);
    }
    if (name === 'capture8' || name === 'capture16') {
      const large = name === 'capture16';
      assert.equal(Buffer.byteLength(current['diagram.json']), large ? 47266 : 24366);
      assert.equal(preview.diagram.observations.wires.length, large ? 221 : 115);
      assert.equal(prepare(current, spec.top, spec.params).wires.length, large ? 178 : 90);
      for (const file of [
        'ArtifactBoard',
        'ArtifactDrivers',
        'ArtifactDrawing',
        'ConeLookup',
        'ArtifactChunks',
        'ArtifactSections',
        'ArtifactScan',
        'ArtifactFields',
        'ArtifactPins',
        'ArtifactWide',
      ])
        assert.ok(report.hashes[file + '.lean']);
      assert.equal(report.hashes['ArtifactProof.lean'], undefined);
    }
    for (const [file, hash] of Object.entries(report.hashes)) {
      if (/^(Artifact|ReadArtifactJSON|TableCase|SheetCase|JointCase|Rejected)/.test(file))
        assert.equal(hash, digest(read('formal/lean/artifact-json/' + file)), file);
      else if (['SVEvidence.lean', 'SVProof.lean'].includes(file))
        assert.equal(hash, digest(read('formal/lean/sv-frontend/' + file)), file);
      else if (file === 'ConeLookup.lean')
        assert.equal(hash, digest(read('formal/lean/scaled/' + file)), file);
      else assert.equal(hash, base.hashes[file], file);
    }
  }
});

test('the last register and final wire of the 16-bit drawing are checked', () => {
  const spec = { ...capture, params: ['W=16'], mode: 'packages' };
  const { files } = prepareDesign(spec);
  const check = (diagram) =>
    prepare({ ...files, 'diagram.json': JSON.stringify(diagram) }, spec.top, spec.params);
  const sheet = JSON.parse(files['diagram.json']);
  const last = sheet.components.find((c) => c.id === 'U17');
  assert.equal(last.terminals[2], 'D32');
  last.terminals[2] = 'D31';
  assert.throws(() => check(sheet), /semantic nets conflict.*D31, D32/);
  last.terminals[2] = 'D32';
  check(sheet);
  const wires = sheet.observations.wires;
  [wires.at(-2).pins, wires.at(-1).pins] = [wires.at(-1).pins, wires.at(-2).pins];
  assert.throws(() => check(sheet), /semantic nets conflict.*data_10, data_9/);
});

test('absolute file arguments preserve escaped keys, object order and CRLF', (t) => {
  const p = mkdtempSync(join(tmpdir(), 'artifact-json-'));
  t.after(() => rmSync(p, { recursive: true, force: true }));
  const current = prepareDesign(pipeline).files;
  const file = (k) => join(p, k);
  const args = [
    '--check',
    file('source.sv'),
    'pipeline',
    '--ir',
    file('sequential.json'),
    '--param',
    'W=2',
  ];
  current['instances.json'] = alternateTable(current['instances.json']);
  for (const [k, v] of Object.entries(current)) writeFileSync(file(k), v);
  assert.throws(() => input(args), /--instances/);
  args.push('--instances', file('instances.json'));
  assert.deepEqual(input(args).files, current);
  writeFileSync(file('instances.json'), Buffer.from([0xff]));
  assert.throws(() => input(args), /encoded data|utf-8/i);
});

test('preflight rejects different applications of the same leaf and inconsistent drawing inputs', () => {
  const check = (patch) => prepare({ ...files, ...patch }, tower.top, tower.params);
  assert.equal(check({}).summary.paths.length, 6);
  for (const edit of [
    (a) => (a[2].path = a[1].path),
    (a) => a[2].parameters.N++,
    (a) => a[3].state.reverse(),
    (a) => (a[4].connections.clk = 'r'),
    (a) => a.pop(),
  ]) {
    const rows = JSON.parse(files['instances.json']);
    edit(rows);
    assert.throws(() => check({ 'instances.json': JSON.stringify(rows) }), /Instance bindings/);
  }
  assert.throws(() => check({ 'parameters.json': '{"W":1}' }), /Parameters/);
  assert.throws(() =>
    check({
      'instances.json': files['instances.json'].replace('"path":', '"\\u0070ath":"bogus","path":'),
    }),
  );
  assert.throws(() =>
    check({
      'diagram.json': files['diagram.json'].replace('"terminals":', '"terminals":{},"terminals":'),
    }),
  );
  const drawing = JSON.parse(files['diagram.json']);
  drawing.components[0].terminals[2] = 'D2';
  assert.throws(() => check({ 'diagram.json': JSON.stringify(drawing) }));
  assert.throws(() => prepare(files, 'other', tower.params));
});
