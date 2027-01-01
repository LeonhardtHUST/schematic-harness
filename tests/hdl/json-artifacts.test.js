import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { input, prepare } from '../../formal/lean/artifact-json/candidate.mjs';
import { boundDesignFiles, prepareDesign, replayDesign } from '../../packages/hdl/design.js';
import { logicWires } from '../../packages/editor/model.js';
import { checkDesignBinding, temporalGoals } from '../../packages/hdl/design-binding.js';

const read = (file) => readFileSync(new URL('../../' + file, import.meta.url), 'utf8');
const evidence = (file) => read('docs/evidence/hdl/' + file);
const digest = (text) => createHash('sha256').update(text).digest('hex');
const receipt = (name) => JSON.parse(evidence('artifact-json/' + name + '.json'));
const archive = (key) => JSON.parse(evidence('design/' + key + '.json'));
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

const reverse = (obj) => Object.fromEntries(Object.entries(obj).reverse());
function alternateTable(text) {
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
    checkTemplates(report.hashes);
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

function assertReplay(key, cert) {
  const replay = archive(key + '-replay');
  assert.deepEqual(replay, {
    status: 'PROVED',
    format: cert.format,
    scope: cert.scope,
    top: cert.spec.top,
    params: cert.spec.params,
    binding: cert.binding,
    audits: cert.proofs.map(({ suite, goals, axioms }) => ({ suite, goals, axioms })),
  });
}

test('shared and independent 16-bit Lean audits have identical goals and design bytes', () => {
  const cert = archive('capture16.design');
  const source = archive('capture16-source');
  const diagram = archive('capture16-board');
  const previous = receipt('capture16');
  const { files } = prepareDesign(cert.spec);
  const { hints, wires } = prepare(files, cert.spec.top, cert.spec.params);
  const [front, board, temporal, joint] = cert.proofs;
  assertReplay('capture16', cert);
  assert.deepEqual(front.goals, source.goals);
  assert.deepEqual(board.goals, diagram.goals);
  assert.deepEqual(temporal.goals, temporalGoals);
  assert.deepEqual(joint.goals, previous.goals);
  for (const report of [source, diagram]) assert.deepEqual(report.axioms, []);
  assert.deepEqual(board.record, diagram.receipts[0]);
  assert.equal(board.record.hashes['hints.json'], digest(JSON.stringify(wires)));
  assert.deepEqual(joint.record, previous.receipts[0]);

  // Only the shared token hint includes top. Check the actual content of both hints.
  const { top, ...tokens } = JSON.parse(hints);
  assert.equal(top, cert.spec.top);
  const standalone = source.receipts[0];
  assert.equal(standalone.hashes['hints.json'], digest(JSON.stringify(tokens)));
  assert.deepEqual(front.record, {
    ...standalone,
    hashes: { ...standalone.hashes, 'hints.json': digest(hints) },
  });

  const modules = { ...previous.hashes };
  delete modules['ArtifactFields.lean'];
  for (const path of [
    'sv-frontend/SVAudit',
    'sequential-diagram/DiagramAudit',
    'temporal-json/TemporalAudit',
    'artifact-json/ArtifactArrays',
  ]) {
    const name = path.split('/')[1] + '.lean';
    modules[name] = digest(read('formal/lean/' + path + '.lean'));
  }
  for (const proof of cert.proofs) assert.deepEqual(proof.modules, modules);
  for (const report of [source, diagram])
    for (const [file, hash] of Object.entries(report.hashes)) {
      const expected = file.startsWith('Wrong')
        ? digest(read('formal/lean/sv-frontend/' + file))
        : modules[file];
      assert.equal(hash, expected, file);
    }
});

test('the workbench rejects each missing goal, a mixed module list or a rewired 16-bit drawing', async () => {
  const cert = JSON.parse(evidence('design/capture16.design.json'));
  const spec = { ...capture, params: ['W=16'], mode: 'packages' };
  const { preview } = prepareDesign(spec);
  const check = (candidate) =>
    checkDesignBinding(candidate, cert.spec, preview.diagram, null, preview.target);
  await check(cert);
  assert.deepEqual(cert.spec, spec);
  assert.equal(preview.gates, 128);
  assert.deepEqual(
    cert.proofs.map(({ goals }) => goals.length),
    [16, 13, 14, 16],
  );
  for (const [i, proof] of cert.proofs.entries()) {
    for (const [index, goal] of proof.goals.entries()) {
      const omitted = structuredClone(cert);
      omitted.proofs[i].goals.splice(index, 1);
      await assert.rejects(check(omitted), /不匹配/, goal);
    }
  }
  const mixed = structuredClone(cert);
  const modules = mixed.proofs[2].modules;
  [modules['SVProof.lean'], modules['TemporalProof.lean']] = [
    modules['TemporalProof.lean'],
    modules['SVProof.lean'],
  ];
  await assert.rejects(check(mixed), /不匹配/);
  for (const file of [
    'SVAudit.lean',
    'DiagramAudit.lean',
    'TemporalAudit.lean',
    'ArtifactAudit.lean',
    'ArtifactDrivers.lean',
    'ArtifactArrays.lean',
  ]) {
    const missing = structuredClone(cert);
    for (const proof of missing.proofs) delete proof.modules[file];
    await assert.rejects(check(missing), /不匹配/, file);
  }
  const ambiguous = structuredClone(cert);
  for (const { modules } of ambiguous.proofs)
    modules['ArtifactFields.lean'] = modules['ArtifactArrays.lean'];
  await assert.rejects(check(ambiguous), /不匹配/);
  const crossed = structuredClone(cert);
  crossed.diagram.components.find((c) => c.id === 'U17').terminals[2] = 'D31';
  await assert.rejects(check(crossed), /不匹配/);
  await assert.rejects(replayDesign(crossed), /semantic nets conflict/);
  const expired = structuredClone(cert);
  expired.binding.hashes['diagram.json'] = '0'.repeat(64);
  await assert.rejects(replayDesign(expired), /Design binding changed: diagram.json/);
});

function checkTemplates(hashes) {
  const roots = [
    '.',
    'artifact-json',
    // EdgeHistory imports nested/Pipeline.lean. A sequential example shares the basename.
    'nested',
    'sequential',
    'frontend',
    'sv-frontend',
    'temporal-json',
    'physical',
    'scaled',
    'composition',
    'sequential-diagram',
  ];
  for (const [name, hash] of Object.entries(hashes)) {
    const path = roots
      .map((dir) => new URL('../../formal/lean/' + dir + '/' + name, import.meta.url))
      .find((path) => existsSync(path));
    assert.ok(path, name);
    assert.equal(hash, digest(readFileSync(path)), name);
  }
}

test('indexing the W=16 drawing changes only the proof modules', () => {
  const classic = archive('capture16.design');
  const indexed = archive('capture16-indexed.design');
  assert.ok(classic.proofs[0].modules['ArtifactDrivers.lean']);
  assert.ok(indexed.proofs[0].modules['ArtifactIndexed.lean']);
  for (const cert of [classic, indexed]) for (const proof of cert.proofs) delete proof.modules;
  assert.deepEqual(indexed, classic);
  assert.deepEqual(archive('capture16-indexed-replay'), archive('capture16-replay'));
});

test('receipt map order is immaterial while exact fields, goals and input bytes are required', async () => {
  const cert = archive('capture32-indexed.design');
  const original = await boundDesignFiles(cert);
  const [source, board, temporal, joint] = cert.proofs;
  board.modules = reverse(board.modules);
  source.record.clock = reverse(source.record.clock);
  source.record.reset = reverse(source.record.reset);
  source.record.overrides = source.record.overrides.map(reverse);
  temporal.record.parameters = reverse(temporal.record.parameters);
  joint.record.parameters = reverse(joint.record.parameters);
  assert.deepEqual(await boundDesignFiles(cert), original);

  const { diagram, target } = prepareDesign(cert.spec).preview;
  for (const change of [
    (p) => (p[1].modules['ArtifactIndexed.lean'] = '0'.repeat(64)),
    (p) => {
      p[1].modules['other.lean'] = p[1].modules['ArtifactIndexed.lean'];
      delete p[1].modules['ArtifactIndexed.lean'];
    },
    (p) => (p[1].modules['extra.lean'] = '0'.repeat(64)),
    (p) => (p[0].record.clock.edge = 'negedge'),
    (p) => (p[0].record.reset.active = 1),
    (p) => delete p[0].record.reset.kind,
    (p) => (p[0].record.overrides[0].value = 31),
    (p) => p[2].record.parameters.HI++,
    (p) => p[3].goals.reverse(),
    // The source receipt holds the actual serialized parameters.json.
    (p) => (p[0].record.parameters = reverse(p[0].record.parameters)),
  ]) {
    const altered = structuredClone(cert);
    change(altered.proofs);
    await assert.rejects(checkDesignBinding(altered, cert.spec, diagram, null, target), /不匹配/);
  }
});

test('workbench checks PRE/CLR per register even after a drawing is rehashed', async () => {
  const cert = archive('capture16-indexed.design');
  const { target } = prepareDesign(cert.spec).preview;
  const check = (p, preview) => checkDesignBinding(p, p.spec, p.diagram, null, preview);
  function changed(alter) {
    const p = structuredClone(cert);
    const { components, observations } = p.diagram;
    alter(components);
    observations.wires = logicWires(components);
    const hash = digest(JSON.stringify(p.diagram));
    p.binding.hashes['diagram.json'] = hash;
    for (const i of [1, 3]) p.proofs[i].record.hashes['diagram.json'] = hash;
    return p;
  }
  function swap(chips, id) {
    const pins = chips.find((c) => c.id === id).terminals;
    [pins[1], pins[4]] = [pins[4], pins[1]];
  }
  const reordered = changed((chips) => chips.reverse());
  for (const preview of [target, undefined]) {
    await check(reordered, preview);
    for (const alter of [
      (chips) => swap(chips, 'U1'),
      (chips) => {
        swap(chips, 'U1');
        swap(chips, 'U17');
      },
      (chips) => {
        chips.find((c) => c.id === 'U17').terminals[12] = 'VCC';
      },
      (chips) => {
        chips.find((c) => c.id === 'U17').power_unit_connections[14] = 'GND';
      },
      (chips) => {
        chips.find((c) => c.id === 'U17').id = 'U1';
      },
    ])
      await assert.rejects(check(changed(alter), preview), /不匹配/);
  }
});

test('the 64- and 65-register drawings cannot swap register proof strategies', async () => {
  const direct = archive('rack8-indexed.design');
  const banked = archive('capture32-indexed.design');
  const name = 'ArtifactBanks.lean';
  const hash = banked.proofs[0].modules[name];
  assert.ok(hash);
  assert.equal(direct.proofs[0].record.registers, 64);
  assert.equal(banked.proofs[0].record.registers, 65);
  for (const proof of direct.proofs) proof.modules[name] = hash;
  for (const proof of banked.proofs) delete proof.modules[name];
  await assert.rejects(boundDesignFiles(direct), /不匹配/);
  await assert.rejects(boundDesignFiles(banked), /不匹配/);
});

test('removing the shared manifest cannot turn four auditors into independent proofs', async () => {
  for (const key of ['tower8-indexed', 'capture16-indexed', 'capture16', 'panel3-indexed']) {
    const cert = archive(key + '.design');
    const source = cert.spec.kind === 'composition' ? 'NestedAudit' : 'SVAudit';
    const auditors = [source, 'DiagramAudit', 'TemporalAudit', 'ArtifactAudit'];
    for (const [i, proof] of cert.proofs.entries()) {
      const name = auditors[i] + '.lean';
      assert.ok(proof.modules[name]);
      proof.modules = { [name]: proof.modules[name] };
    }
    await assert.rejects(boundDesignFiles(cert), /不匹配/);
    for (const [i, proof] of cert.proofs.entries())
      proof.modules[auditors[i].replace('Audit', 'Proof') + '.lean'] = digest(auditors[i]);
    await assert.rejects(boundDesignFiles(cert), /不匹配/);
  }
});

test('receipt shapes and circuit checks apply to both independent and shared manifests', async () => {
  for (const key of ['sequential', 'composition', 'panel3-indexed']) {
    const cert = archive(key + '.design');
    const { spec, diagram } = cert;
    const { target, instances } = prepareDesign(spec).preview;
    const check = (p) =>
      checkDesignBinding(p, spec, diagram, cert.binding.document, target, instances);
    await check(cert);
    for (const alter of [
      (c) => (c.binding.hashes['extra.txt'] = digest('x')),
      (c) => (c.proofs[0].record.reset = null),
      (c) => (c.proofs[0].record.hashes['hints.json'] = null),
      (c) => (c.proofs[1].record.claim = true),
      (c) => (c.proofs[1].record.hashes['extra.txt'] = digest('x')),
      (c) => (c.proofs[1].record.hashes['hints.json'] = null),
      (c) => c.proofs[1].record.components++,
      (c) => (c.proofs[2].record.tokens = 1),
      (c) => (c.proofs[3].record.outputs = []),
      (c) => (c.proofs[0].record.gates = ++c.proofs[2].record.gates),
      (c) => (c.proofs[0].modules['Grammar.lean'] = digest('replacement')),
      (c) => delete c.proofs[0].modules['lean-toolchain'],
    ]) {
      const changed = structuredClone(cert);
      alter(changed);
      await assert.rejects(check(changed), /不匹配/);
    }
    // Verify an open document without calling the mapping service first.
    const direct = (c) =>
      checkDesignBinding(c, spec, diagram, cert.binding.document, undefined, instances);
    await direct(cert);
    for (const alter of [
      (r) => (r.clock.name = 'missing'),
      (r) => (r.clock.edge = 'negedge'),
      (r) => (r.reset.name = r.clock.name),
      (r) => ([r.clock.name, r.reset.name] = [r.reset.name, r.clock.name]),
      (r) => (r.reset.active = 1),
      (r) => (r.reset.kind = 'sync'),
    ]) {
      const changed = structuredClone(cert);
      alter(changed.proofs[0].record);
      await assert.rejects(direct(changed), /不匹配/);
    }
    for (const i of [0, 1]) {
      const changed = structuredClone(cert);
      changed.proofs[i].record.hashes['hints.json'] = digest('different');
      await assert.rejects(boundDesignFiles(changed), /hints differ/);
    }
  }
});

test('independent workbench receipts require a proof module and its own auditor', async () => {
  for (const path of [
    'windows-design/hierarchy',
    'windows-design/composition',
    'siyuan-desktop/tower',
    'design/hierarchy',
    'design/composition',
    'design/sequential',
    'design/without-diagram',
    'dsh-native/tower',
  ]) {
    const cert = JSON.parse(evidence(path + '.design.json'));
    const { spec, diagram, binding } = cert;
    const { target, instances } = prepareDesign(spec, diagram ?? undefined).preview;
    const check = (claim) =>
      checkDesignBinding(claim, spec, diagram, binding.document, target, instances);
    await check(cert);
    for (const [i, proof] of cert.proofs.entries()) {
      const name =
        {
          elaboration: 'CheckDesign',
          'elaboration-json': 'WitnessProof',
          composition: 'CompositionProof',
          nested: 'NestedProof',
          'sv-frontend': 'SVProof',
          'sequential-diagram': 'DiagramProof',
          'temporal-json': 'TemporalProof',
          'artifact-json': 'ArtifactProof',
        }[proof.suite] + '.lean';
      assert.ok(proof.modules[name], name);
      const changed = structuredClone(cert);
      delete changed.proofs[i].modules[name];
      await assert.rejects(check(changed), /不匹配/, path + ' ' + name);
      const reader =
        {
          elaboration: 'HierarchySyntax',
          'elaboration-json': 'Witness',
          composition: 'ReadComposition',
          nested: 'ReadNested',
          'sv-frontend': 'SVEvidence',
          'sequential-diagram': 'ReadDiagram',
          'temporal-json': 'ReadTemporal',
          'artifact-json': 'ReadArtifactJSON',
        }[proof.suite] + '.lean';
      assert.ok(proof.modules[reader], reader);
      const truncated = structuredClone(cert);
      delete truncated.proofs[i].modules[reader];
      await assert.rejects(check(truncated), /不匹配/, path + ' ' + reader);
      const missingGoal = structuredClone(cert);
      missingGoal.proofs[i].goals.shift();
      await assert.rejects(check(missingGoal), /不匹配/, path + ' ' + proof.suite);
    }
  }
});

test('independent joint proofs bind the selected case, source and optional drawing', async () => {
  for (const [file, names] of [
    ['sequential', ['SheetCase', 'SVProof', 'SVEvidence', 'DiagramProof']],
    ['composition', ['JointCase', 'NestedProof', 'DiagramProof']],
    ['without-diagram', ['TableCase', 'NestedProof']],
  ]) {
    const cert = archive(file + '.design');
    const { spec, diagram, binding } = cert;
    const { target, instances } = prepareDesign(spec, diagram ?? undefined).preview;
    const check = () =>
      checkDesignBinding(cert, spec, diagram, binding.document, target, instances);
    const modules = cert.proofs.at(-1).modules;
    await boundDesignFiles(cert);
    for (const name of names) {
      const key = name + '.lean';
      const value = modules[key];
      assert.ok(value, key);
      delete modules[key];
      await assert.rejects(check(), /不匹配/, key);
      await assert.rejects(boundDesignFiles(cert), /不匹配/, key);
      modules[key] = value;
    }
    const other = file === 'sequential' ? 'JointCase' : 'SheetCase';
    modules[other + '.lean'] = modules[names[0] + '.lean'];
    delete modules[names[0] + '.lean'];
    await assert.rejects(check(), /不匹配/);
  }
});

test('matching hierarchy receipts still need the preview and regenerated expansion', async () => {
  const original = archive('hierarchy.design');
  const { spec, diagram, binding } = original;
  const { target } = prepareDesign(spec, diagram).preview;
  for (const key of ['parameters', 'tokens', 'flat', 'scalar', 'gates']) {
    const cert = structuredClone(original);
    const check = () => checkDesignBinding(cert, spec, diagram, binding.document, target);
    for (const { record } of cert.proofs) {
      if (key === 'parameters') record.parameters.bogus = 42;
      else record[key]++;
    }
    await assert.rejects(boundDesignFiles(cert), /不匹配|elaboration witness/, key);
    if (key !== 'parameters' && key !== 'gates')
      for (const { record } of cert.proofs) record[key] = 0;
    await assert.rejects(check(), /不匹配/, key);
  }
});

test('the older independent drawing and joint proof aliases remain valid', async () => {
  // Use the independent reader's actual hints, which omit the top name.
  const cert = archive('capture16.design');
  const [source, board, temporal, joint] = cert.proofs;
  const audit = archive('capture16-source');
  source.modules = audit.hashes;
  source.record = audit.receipts[0];
  board.modules = archive('capture16-board').hashes;
  temporal.modules = archive('sequential.design').proofs[2].modules;
  joint.modules = receipt('capture16').hashes;
  await boundDesignFiles(cert);
  for (const [proof, name] of [
    [board, 'ArtifactDrawing.lean'],
    [joint, 'ArtifactWide.lean'],
    [joint, 'ArtifactSource.lean'],
    [joint, 'ArtifactDrawing.lean'],
    [joint, 'ArtifactPins.lean'],
  ]) {
    const digest = proof.modules[name];
    delete proof.modules[name];
    await assert.rejects(boundDesignFiles(cert), /不匹配/, name);
    proof.modules[name] = digest;
  }
});

// The two readers use distinct hints. Each archive must agree with the
// frozen design bytes, its own file set and a second kernel invocation.
for (const [top, width, states, chips, wireCount, hintCount] of [
  ['capture', 16, 33, 47, 221, 178],
  ['capture', 24, 49, 69, 321, 266],
  ['capture', 32, 65, 92, 427, 354],
  ['capture', 34, 69, 98, 455, 376],
  ['edge_capture', 34, 71, 100, 463, 379],
  ['tower', 8, 32, 24, 108, 72],
  ['tower', 16, 64, 48, 212, 144],
  ['tower', 24, 96, 72, 316, 216],
  ['tower', 32, 128, 96, 420, 288],
  ['tower', 33, 132, 99, 433, 297],
  ['rack', 4, 32, 24, 104, 68],
  ['rack', 8, 64, 48, 204, 136],
  ['rack', 12, 96, 72, 304, 204],
  ['rack', 16, 128, 96, 404, 272],
  ['panel', 3, 57, 44, 188, 122],
  ['panel', 12, 129, 98, 413, 275],
  ['toggle', 128, 128, 96, 516, 384],
  ['toggle', 132, 132, 99, 532, 396],
  ['duo', 64, 128, 96, 452, 320],
  ['duo', 66, 132, 99, 466, 330],
]) {
  const key = (top === 'edge_capture' ? 'edge' : top) + width + '-indexed';
  test(
    key + ' binds each workbench audit and its cold replay to the physical drawing',
    async () => {
      const cert = archive(key + '.design');
      const { spec, diagram, proofs } = cert;
      const single = top === 'capture' || top === 'edge_capture' || top === 'toggle';
      const source =
        top === 'toggle' || top === 'duo'
          ? evidence('nested/' + top + '.sv')
          : single
            ? top === 'capture'
              ? capture.source
              : evidence('design/edge.sv')
            : tower.source +
              (top === 'tower' ? '' : evidence('nested/rack.sv')) +
              (top === 'panel' ? evidence('nested/panel.sv') : '');
      assert.deepEqual(spec, {
        ...(single ? capture : tower),
        top,
        source,
        params: ['W=' + width],
        mode: 'packages',
      });
      const files = await boundDesignFiles(cert);
      const input = prepare(files, top, spec.params);
      assert.deepEqual(
        [
          input.source.registers,
          diagram.components.length,
          diagram.observations.wires.length,
          input.wires.length,
        ],
        [states, chips, wireCount, hintCount],
      );
      assert.deepEqual(
        proofs.map(({ goals }) => goals.length),
        [single ? 16 : 20, 13, 14, 16],
      );
      const [front, board, temporal, joint] = proofs;
      checkTemplates(front.modules);
      assert.ok(front.modules['ArtifactIndexed.lean']);
      assert.equal(Object.hasOwn(front.modules, 'ArtifactBanks.lean'), states > 64);
      assert.equal(Object.hasOwn(temporal.modules, 'ArtifactTemporal.lean'), hintCount >= 178);
      assert.equal(Object.hasOwn(temporal.modules, 'TemporalProof.lean'), hintCount < 178);
      assert.ok(front.modules['ParseStep.lean']);
      const deep = !single && states > 64;
      assert.equal(Object.hasOwn(front.modules, 'ArtifactDeep.lean'), deep);
      assert.equal(Object.hasOwn(front.modules, 'ArtifactWide.lean'), !deep);
      const { 'diagram.json': sheet, ...rest } = files;
      const ir = { 'sequential.json': files['sequential.json'] };
      for (const [proof, record, parts] of [
        [front, input.source, { ...rest, 'hints.json': input.hints }],
        [
          board,
          input.diagram,
          { ...ir, 'diagram.json': sheet, 'hints.json': JSON.stringify(input.wires) },
        ],
        [temporal, input.temporal, { ...ir, 'parameters.json': files['parameters.json'] }],
        [joint, input.summary, files],
      ]) {
        const hashes = Object.fromEntries(
          Object.entries(parts).map(([name, text]) => [name, digest(text)]),
        );
        assert.deepEqual(proof.record, { ...record, hashes });
        assert.deepEqual(proof.axioms, []);
      }
      assertReplay(key, cert);
    },
  );
}

for (const width of [32, 34])
  test(
    'standalone ' + width + '-bit indexed readers agree with all three workbench projections',
    () => {
      const key = 'capture' + width + '-indexed';
      const cert = archive(key + '.design');
      for (const [i, suffix] of ['source', 'board', 'temporal'].entries()) {
        const audit = archive(key + '-' + suffix);
        assert.deepEqual(audit.axioms, []);
        assert.deepEqual(audit.goals, cert.proofs[i].goals);
        const record = structuredClone(cert.proofs[i].record);
        if (i === 0) {
          const { hints } = prepare(prepareDesign(cert.spec).files, 'capture', cert.spec.params);
          const { top, ...tokens } = JSON.parse(hints);
          assert.equal(top, 'capture');
          assert.equal(record.hashes['hints.json'], digest(hints));
          record.hashes['hints.json'] = digest(JSON.stringify(tokens));
        }
        assert.deepEqual(audit.receipts, [record]);
        if (suffix === 'board') {
          const direct = receipt('capture' + width + '-direct-board');
          const { 'ArtifactBanks.lean': banks, ...hashes } = audit.hashes;
          assert.ok(banks);
          assert.deepEqual({ ...audit, hashes }, direct);
        }
        if (suffix === 'temporal') {
          assert.equal(
            audit.hashes['ArtifactTemporal.lean'],
            cert.proofs[i].modules['ArtifactTemporal.lean'],
          );
          assert.equal(
            audit.hashes['Rejected.lean'],
            digest(read('formal/lean/temporal-json/Rejected.lean')),
          );
          delete audit.hashes['Rejected.lean'];
        }
        checkTemplates(audit.hashes);
      }
    },
  );

test('odd register banks require the final channel and package on each physical drawing', () => {
  for (const key of [
    'capture32-indexed',
    'capture34-indexed',
    'edge34-indexed',
    'panel12-indexed',
  ]) {
    const cert = archive(key + '.design');
    const sample = receipt(key + '-boundary');
    checkTemplates(sample.templates);
    const history = key === 'edge34-indexed';
    if (history) {
      assert.ok(sample.templates['Pipeline.lean']);
      assert.ok(sample.templates['EdgeHistory.lean']);
    }
    for (const file of ['ArtifactBanks.lean', 'ArtifactLayout.lean', 'BankBoundary.lean'])
      assert.ok(sample.templates[file], file);
    assert.deepEqual(sample.hashes, {
      ...cert.binding.hashes,
      'hints.json': cert.proofs[1].record.hashes['hints.json'],
    });
    assert.deepEqual(sample.audit, {
      goals: [
        'DiagramProof.implementation',
        'DiagramProof.channels',
        'DiagramProof.schematic',
        'DiagramProof.correct',
        'BankBoundary.lastChannel',
        'BankBoundary.omitted',
        'BankBoundary.missingPackage',
        ...(history
          ? [
              'EdgeHistory.one',
              'EdgeHistory.traces',
              'EdgeHistory.pins',
              'EdgeHistory.wiring',
              'EdgeHistory.correct',
              'EdgeHistory.outputs',
              'EdgeHistory.crossed',
              'EdgeHistory.rejectsBypass',
            ]
          : []),
      ],
      axioms: [],
    });
  }
});

test('the driver and register trials measure the same inputs in opposite orders', () => {
  for (const [name, key, variants] of [
    ['driver', 'capture16', ['classic', 'indexed']],
    ['register', 'capture32-indexed', ['direct', 'halves', 'quarters', 'indexed']],
  ]) {
    const sample = receipt(name + '-profile');
    const cert = archive(key + '.design');
    checkTemplates(sample.templates);
    assert.deepEqual(sample.hashes, {
      ...cert.binding.hashes,
      'hints.json': cert.proofs[1].record.hashes['hints.json'],
    });
    assert.deepEqual(
      sample.samples.map((row) => row.name),
      [...variants, ...variants.toReversed()],
    );
    for (const trial of sample.samples) {
      assert.ok(trial.seconds > 0 && trial.peakKiB > 0 && trial.heartbeats > 0);
      assert.equal(trial.end - trial.start, trial.heartbeats);
    }
    function max(variant, field) {
      return Math.max(...sample.samples.filter((s) => s.name === variant).map((s) => s[field]));
    }
    for (const field of ['heartbeats', 'peakKiB'])
      assert.ok(max('indexed', field) < max(variants[0], field));
    if (name === 'register')
      assert.deepEqual(sample.audit, {
        goals: [
          'Bank.join',
          'Bank.halves',
          'DiagramProof.channels',
          'DiagramProof.schematic',
          'BankAudit.spare',
        ],
        axioms: [],
      });
  }
});

test('all indexed driver controls reuse the exact workbench modules and receipts', () => {
  const proof = receipt('indexed-controls');
  const cert = archive('capture16-indexed.design');
  checkTemplates(proof.hashes);
  const { 'IndexedRejected.lean': negative, ...modules } = proof.hashes;
  assert.ok(negative);
  assert.deepEqual(cert.proofs[0].modules, modules);
  for (const { suite, goals, axioms, record } of cert.proofs) {
    const audit = suite === 'artifact-json' ? proof : proof.audits[suite];
    assert.deepEqual(audit.goals, goals);
    assert.deepEqual(audit.axioms, axioms);
    assert.deepEqual(audit.receipts, [record]);
  }
  assert.deepEqual(proof.rejected, [
    'D32 to D31',
    'colliding absent gate',
    'pin on both sides',
    'duplicate key',
    'excess depth',
    'stale source.sv',
    'stale sequential.json',
    'stale parameters.json',
    'stale diagram.json',
    'stale hints.json',
    'stale wires.json',
    'rewired U17.2',
    'assumed driver',
  ]);
});

for (const name of ['capture16', 'panel12', 'toggle128', 'duo64'])
  test(
    name + ' requires every shared module even if all four receipts omit the same file',
    async () => {
      const cert = archive(name + '-indexed.design');
      const { target, diagram, instances } = prepareDesign(cert.spec).preview;
      const check = (input) =>
        checkDesignBinding(input, cert.spec, diagram, null, target, instances);
      await check(cert);
      if (instances) {
        for (const paths of [undefined, [null], [false, ...cert.proofs[0].record.paths.slice(1)]]) {
          const changed = structuredClone(cert);
          changed.proofs[0].record.paths = paths;
          await assert.rejects(check(changed), /不匹配/);
        }
      }
      for (const file of Object.keys(cert.proofs[0].modules)) {
        const changed = structuredClone(cert);
        for (const proof of changed.proofs) delete proof.modules[file];
        await assert.rejects(check(changed), /不匹配/, file);
      }
      for (const edit of [
        (proofs) => proofs[0].goals.pop(),
        (proofs) => proofs[0].axioms.push('DiagramProof.implementation'),
        (proofs) => proofs[0].record.gates++,
        (proofs) => proofs[1].record.components++,
        (proofs) => (proofs[0].record.hashes['hints.json'] = proofs[1].record.hashes['hints.json']),
        (proofs) => (proofs[1].modules['ArtifactIndexed.lean'] = '0'.repeat(64)),
        (proofs) => {
          for (const { modules } of proofs) delete modules['ParseStep.lean'];
        },
        (proofs) => {
          for (const { modules } of proofs) modules['ArtifactFields.lean'] = '0'.repeat(64);
        },
        (proofs) => {
          for (const { modules } of proofs) {
            const [from, to] = instances
              ? ['ArtifactDeep.lean', 'ArtifactWide.lean']
              : ['ArtifactWide.lean', 'ArtifactDeep.lean'];
            modules[to] = modules[from];
            delete modules[from];
          }
        },
        (proofs) => {
          for (const { modules } of proofs)
            modules['ArtifactIndexed.lean'] = modules['ArtifactLayout.lean'];
        },
      ]) {
        const changed = structuredClone(cert);
        edit(changed.proofs);
        await assert.rejects(check(changed), /不匹配/);
      }
    },
  );
