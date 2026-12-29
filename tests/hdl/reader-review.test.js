import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { createService } from '../../apps/server/index.js';
import { createClient } from '../../packages/client/index.js';
import { fanoutGates, mixedGates } from '../../scripts/check-symbols.mjs';
import { readerPrompt, parseReaderResult } from '../../packages/reader/index.js';
import { validateIRRevision } from '../../packages/core/ir-lifecycle.js';
import { checkBinding } from '../../packages/workbench/verification.js';
import { familyGroups, observedSymbol } from '../../packages/core/logic-styles.js';

const file = (path) => new URL('../../docs/evidence/hdl/reader/' + path, import.meta.url);
const read = (path) => readFileSync(file(path), 'utf8');
const sha = (path) =>
  createHash('sha256')
    .update(readFileSync(file(path)))
    .digest('hex');
const contract = JSON.parse(read('interface.json'));
const reference = read('reference.v');
const style = 'structural';
const note = 'A 和 B 在无圆点处不连接，分别同时接入 G1 异或门和 G2 与门，输出为 SUM 和 COUT。';
const proof = process.env.SCHEMATIC_TEST_PROOF === '1';

function blindAnswer() {
  const ir = parseReaderResult(read('blind.txt'), 'isolated-codex-agent');
  Object.assign(ir.provenance.reader, {
    mode: 'isolated-blind',
    imageSha256: sha('source.png'),
    promptSha256: sha('instructions.txt'),
    responseSha256: sha('blind.txt'),
  });
  assert.equal(ir.read_status, 'provisional');
  assert.deepEqual(
    ir.components.map((c) => [c.id, c.type, c.terminals]),
    [
      ['G1', 'logic.xor', { A: 'A', B: 'B', Y: 'SUM' }],
      ['G2', 'logic.and', { A: 'A', B: 'B', Y: 'COUT' }],
    ],
  );
  return ir;
}

// Historical fixture, prepared before the service supported per-gate review.
function transcription() {
  const ir = blindAnswer();
  for (const chip of ir.components) {
    assert.deepEqual(chip.pins_unobserved, ['VCC', 'GND']);
    chip.type = chip.type.replace('logic.', 'logic_basic.');
    chip.device_class = 'logic_gate';
    delete chip.pins_unobserved;
  }
  return ir;
}

async function launch(t, lean = false) {
  const { server, pairing } = createService({ lean });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  return { base, pairing };
}

async function session(t) {
  const { base, pairing } = await launch(t, proof ? 'lean' : false);
  const client = createClient(base);
  await client.pair(pairing);
  return client;
}

async function review(client, ir, action, options = {}) {
  const { revision_state: state } = await client.operate('validate', ir);
  assert.ok(state);
  const crossing = action === 'confirm_crossing';
  const confirmation = {
    expectedHash: state.hash,
    expectedRevision: state.revision,
    note,
    ...(crossing && {
      crossingId: 'x1',
      resolution: 'disconnected',
      evidence: { kind: 'user-confirmation', note },
    }),
    ...options,
  };
  const result = await client.operate(
    action,
    { ...ir, revision_state: state },
    {
      [crossing ? 'crossingConfirmation' : 'readingConfirmation']: confirmation,
    },
  );
  return { ...result.ir, revision_state: result.revision_state };
}

async function verifyGateReading(name, client, reviewed, contract) {
  const path = '../../symbols/' + name + '.proof.json';
  const reference = read('../examples/' + name + '.v');
  const options = { style, contract, reference };
  const result = await client.prove(reviewed, options);
  const { comparison, generated } = result.verification;
  assert.equal(comparison.status, 'PASS');
  if (proof) {
    assert.equal(generated.status, 'PROVED');
    assert.equal(generated.scope, 'diagram-export-reference');
    assert.deepEqual(generated.certificate.axioms, []);
    assert.ok(generated.certificate.goals.includes('Pins.bound'));
    await checkBinding(result, reviewed, options);
    if (process.env.SCHEMATIC_READER_EVIDENCE === '1')
      writeFileSync(file(path), JSON.stringify(generated.certificate, null, 2) + '\n');
  }
  const archived = JSON.parse(read(path));
  assert.equal(result.source, archived.source);
  assert.equal(reference, archived.reference);
  if (proof) assert.deepEqual(generated.certificate, archived);
}

const fanoutAnswer = () =>
  parseReaderResult(read('../../symbols/fanout-reader.txt'), 'isolated-codex-agent');
const fanoutNote = 'Generated fixture only. A and B cross N1 without a connection in fanout.v.';
const fanoutDecisions = {
  abstractGates: ['G1', 'G2', 'G3', 'G4', 'G5'],
  keepFamilies: ['s2', 's4', 's5'],
  note: fanoutNote,
};

test('an unedited reading of four-way fanout needs two crossing decisions and three explicit family acknowledgements', async (t) => {
  const raw = fanoutAnswer();
  const client = await session(t);
  const { ir: expected, options, contract } = fanoutGates();
  assert.equal(
    sha('../../symbols/fanout.png'),
    '5eff79aa3628e8dc52eac3d6eb5eb682a30e06b410794c36d780c9ecc35c3f84',
  );
  assert.equal(
    sha('../../symbols/fanout-reader.txt'),
    'fb51feee0b5094879746f216856067e6ad3554653794e48fca2a7e69f68faa4b',
  );
  const electrical = (ir) =>
    ir.components.map(({ id, type, terminals }) => ({ id, type, terminals }));
  assert.deepEqual(electrical(raw), electrical(expected));
  assert.deepEqual(
    raw.observations.crossings.map((x) => [x.id, x.geometry, x.dot, x.resolution]),
    [
      ['jG3', 'T', 'present', 'connected'],
      ['crossA', 'X', 'absent', 'ambiguous'],
      ['jN1', 'T', 'present', 'connected'],
      ['jG4', 'T', 'present', 'connected'],
      ['crossB', 'X', 'absent', 'ambiguous'],
    ],
  );
  const decide = (ir, crossingId) =>
    review(client, ir, 'confirm_crossing', {
      crossingId,
      note: fanoutNote,
      evidence: { kind: 'user-confirmation', note: fanoutNote },
    });
  const accept = (ir, patch) =>
    review(client, ir, 'confirm_reading', { ...fanoutDecisions, ...patch });
  assert.deepEqual((await client.operate('render', raw, options)).report.unresolved_crossings, [
    'crossA',
    'crossB',
  ]);
  const one = await decide(raw, 'crossB');
  await assert.rejects(accept(one), { code: 'IR_READING_INCOMPLETE' });
  const resolved = await decide(one, 'crossA');
  for (const change of [
    { keepFamilies: ['s2', 's4'] },
    { keepFamilies: ['interpretation.detected_families'] },
    { abstractGates: ['G1', 'G2', 'G3', 'G4'] },
  ])
    await assert.rejects(accept(resolved, change), { code: 'IR_READING_INCOMPLETE' });
  const reviewed = await accept(resolved);
  const history = validateIRRevision(reviewed.revision_state).history;
  assert.equal(history.length, 3);
  assert.deepEqual(history.at(-1).familyQuestions, [raw.uncertainties.at(-1)]);
  assert.deepEqual(history.at(-1).keepFamilies, fanoutDecisions.keepFamilies);
  assert.deepEqual(reviewed.interpretation, raw.interpretation);
  assert.deepEqual(reviewed.observations.symbols, raw.observations.symbols);
  assert.deepEqual(
    reviewed.components.map((c) => c.symbol_origin),
    raw.components.map((c) => c.symbol_origin),
  );
  assert.deepEqual(electrical(reviewed), electrical(expected));
  await verifyGateReading('fanout', client, reviewed, contract);
});

test('a sheet-wide family question must cover only unambiguous gate-to-observation links', () => {
  const sheet = fanoutAnswer();
  const group = (ir) => [...familyGroups(ir).values()].flat().map((c) => c.id);
  assert.deepEqual(group(sheet), ['G2', 'G4', 'G5']);
  for (const change of [
    (ir) => ir.observations.symbols.pop(),
    (ir) => ir.observations.symbols.push({ id: 'other' }),
    (ir) => (ir.components[0].symbol_observation = 's2'),
    (ir) => (ir.components[0].model = 'SN74HC86N'),
    (ir) => (ir.components[1].symbol_origin.candidate_families = ['IEC', 'IEEE']),
    (ir) => (ir.interpretation.detected_families = ['IEC', 'IEC', 'GB/T']),
    (ir) => (ir.uncertainties.at(-1).alternatives = ['NAND', 'AND']),
    (ir) => ir.uncertainties.push({ ...ir.uncertainties.at(-1), target: 's4' }),
    (ir) => ir.uncertainties.push({ ...ir.uncertainties.at(-1) }),
  ]) {
    const ir = structuredClone(sheet);
    change(ir);
    assert.deepEqual(group(ir), []);
  }
});

const mixedAnswer = () =>
  parseReaderResult(read('../../symbols/mixed-reader.txt'), 'isolated-codex-agent');
const mixedNote = 'Generated test oracle only. A and N3 are separate in mixed.v.';

test('a blind six-gate reading preserves the visible branch and separates family questions from connectivity', async (t) => {
  const raw = mixedAnswer();
  const { ir: expected, options, contract } = mixedGates();
  const c = await session(t);
  assert.equal(
    sha('../../symbols/mixed.png'),
    '18d35d3d05127b567441f6c5310183211d04d89363aa9e444748254e340b8b36',
  );
  assert.equal(
    sha('../../symbols/mixed-reader.txt'),
    'b3855aecc296d1ac2c2e7b2bef5cc2a51b6639a285db79823eac75438c822c04',
  );
  assert.equal(
    createHash('sha256').update(readerPrompt()).digest('hex'),
    '8c593aefefa54d95bb17e39bd8b05a68aef391706067833fe8ea36170f712ad7',
  );
  const electrical = (ir) =>
    ir.components.map(({ id, type, terminals }) => ({ id, type, terminals }));
  assert.deepEqual(electrical(raw), electrical(expected));
  assert.deepEqual(
    raw.observations.crossings.map((x) => [x.geometry, x.dot, x.resolution]),
    [
      ['T', 'present', 'connected'],
      ['X', 'absent', 'ambiguous'],
    ],
  );
  const preview = await c.operate('render', raw, options);
  assert.deepEqual(preview.report.unresolved_crossings, ['X1']);
  assert.match(preview.svg, /UNRESOLVED/);
  const abstractGates = expected.components.map((chip) => chip.id);
  const keepFamilies = ['S2', 'S3', 'S5'];
  const decisions = { abstractGates, keepFamilies, note: mixedNote };
  const crossing = {
    crossingId: 'X1',
    note: mixedNote,
    evidence: { kind: 'user-confirmation', note: mixedNote },
  };
  await assert.rejects(review(c, raw, 'confirm_reading', decisions), {
    code: 'IR_READING_INCOMPLETE',
  });
  const resolved = await review(c, raw, 'confirm_crossing', crossing);
  for (const ids of [[], ['S2'], ['X1', ...keepFamilies], ['S1', ...keepFamilies]]) {
    await assert.rejects(
      review(c, resolved, 'confirm_reading', { ...decisions, keepFamilies: ids }),
      (e) => ['IR_READING_INCOMPLETE', 'IR_PATCH_INVALID'].includes(e.code),
    );
  }
  const reviewed = await review(c, resolved, 'confirm_reading', decisions);
  assert.deepEqual(
    reviewed.revision_state.history.at(-1).familyQuestions,
    raw.uncertainties.filter((q) => keepFamilies.includes(q.target)),
  );
  assert.deepEqual(
    reviewed.components.map((g) => g.symbol_origin),
    raw.components.map((g) => g.symbol_origin),
  );
  assert.deepEqual(electrical(reviewed), electrical(expected));
  await verifyGateReading('mixed', c, reviewed, contract);
  for (const alternatives of [
    ['or', 'and'],
    ['IEC', 'GB/T', 'other'],
  ]) {
    const bad = mixedAnswer();
    bad.uncertainties.find((q) => q.target === 'S2').alternatives = alternatives;
    const variant = await review(c, bad, 'confirm_crossing', crossing);
    await assert.rejects(review(c, variant, 'confirm_reading', decisions), {
      code: 'IR_READING_INCOMPLETE',
    });
  }
});

test('a canonical gate can retain family ambiguity, but an unclassified alias requires review', async (t) => {
  const raw = mixedAnswer();
  raw.observations.crossings = [];
  raw.uncertainties = raw.uncertainties.filter((q) => q.target === 'S2');
  for (const chip of raw.components) {
    delete chip.pins_unobserved;
    chip.device_class = 'logic_gate';
  }
  const c = await session(t);
  const decision = { abstractGates: ['G2'], keepFamilies: ['S2'], note: mixedNote };
  const alias = structuredClone(raw);
  alias.components[0].type = 'logic.nand';
  delete alias.components[0].device_class;
  await assert.rejects(review(c, alias, 'confirm_reading', decision), {
    code: 'IR_READING_INCOMPLETE',
  });
  const confirmed = await review(c, raw, 'confirm_reading', decision);
  assert.deepEqual(confirmed.components, raw.components);
  assert.deepEqual(confirmed.revision_state.history[0].familyQuestions, raw.uncertainties);
});

test('review projects only explicitly selected abstract gates from an unedited Reader answer', async (t) => {
  const c = await session(t);
  const raw = blindAnswer();
  const archive = JSON.parse(read('reviewed.json'));
  raw.document_id = archive.ir.document_id;
  raw.provenance.reader.completed_at = archive.ir.provenance.reader.completed_at;
  const abstractGates = ['G1', 'G2'];
  const confirm = (ir, ids = abstractGates) =>
    review(c, ir, 'confirm_reading', { abstractGates: ids });
  await assert.rejects(confirm(raw), { code: 'IR_READING_INCOMPLETE' });
  const resolved = await review(c, raw, 'confirm_crossing');
  for (const bad of [null, 'G1', ['G1', 'G1'], ['G1', 'other']])
    await assert.rejects(confirm(resolved, bad), { code: 'IR_PATCH_INVALID' });
  for (const partial of [[], ['G1']])
    await assert.rejects(confirm(resolved, partial), { code: 'IR_READING_INCOMPLETE' });
  const ir = await confirm(resolved);
  assert.deepEqual(ir.observations, resolved.observations);
  assert.deepEqual(ir.revision_state.ir, archive.ir);
  const history = validateIRRevision(ir.revision_state).history;
  assert.equal(history.length, 2);
  assert.deepEqual(
    history.at(-1).abstractGates,
    raw.components.map(({ id, type, pins_unobserved }) => ({ id, type, pins_unobserved })),
  );
  const result = await c.prove(ir, { style, contract, reference });
  assert.equal(result.source, read('export.v'));
  assert.equal(result.verification.comparison.status, 'PASS');
  if (proof) {
    assert.equal(result.verification.generated.status, 'PROVED');
    await checkBinding(result, ir, { style, contract, reference });
    assert.deepEqual(result.verification.generated.certificate, JSON.parse(read('proof.json')));
  }
  await assert.rejects((await session(t)).operate('verilog', ir, { style, contract }), {
    code: 'IR_CONFIRMATION_UNVERIFIED',
  });
  history.at(-1).abstractGates[0].type = 'logic.or';
  await assert.rejects(c.operate('verilog', ir, { style, contract }), {
    code: 'IR_CONFIRMATION_UNVERIFIED',
  });
});

test('abstract review rejects hardware, unobserved signal pins and unknown device types', async (t) => {
  const c = await session(t);
  const missing = parseReaderResult(read('blind.txt'), 'isolated-codex-agent');
  delete missing.components[0].terminals.B;
  assert.equal((await c.operate('validate', missing)).revision_state, undefined);
  for (const fields of [
    { model: {} },
    { package_id: 'U1' },
    { power_terminals: { VCC: 'A' } },
    { value: 'SN74HC86N' },
    { terminals: { A: 'A', B: 'B', Y: 'SUM', VCC: 'A' } },
    { type: 'logic.unknown' },
    { pins_unobserved: ['B'] },
    { pins_unobserved: ['VCC', 'VCC'] },
  ]) {
    const ir = parseReaderResult(read('blind.txt'), 'isolated-codex-agent');
    ir.observations.crossings = [];
    ir.uncertainties = [];
    Object.assign(ir.components[0], fields);
    await assert.rejects(
      review(c, ir, 'confirm_reading', { abstractGates: ['G1', 'G2'] }),
      { code: 'IR_PATCH_INVALID' },
      JSON.stringify(fields),
    );
  }
});

test('blind Reader transcription requires a crossing decision and a separate session-bound review before HDL export', async (t) => {
  const c = await session(t);
  const raw = parseReaderResult(read('blind.txt'), 'isolated-codex-agent');
  const preview = await c.operate('render', raw, { backend: 'svg' });
  assert.deepEqual(preview.report.components[0].symbol_reference.refs, ['IEEE91:5.1-11', 'A00348']);
  assert.deepEqual(preview.report.components[0].pins_unobserved, ['VCC', 'GND']);
  assert.deepEqual(preview.report.unresolved_crossings, ['x1']);
  assert.match(preview.svg, /UNRESOLVED CONNECTIVITY/);
  await assert.rejects(c.operate('render', raw, { backend: 'schemdraw' }), {
    code: 'RENDER_UNSUPPORTED',
  });
  const draft = transcription();
  const exportHDL = (ir) => c.operate('verilog', ir, { style, contract, verify: { reference } });
  await assert.rejects(exportHDL(draft), /unresolved schematic/);
  await assert.rejects(review(c, draft, 'confirm_reading'), { code: 'IR_READING_INCOMPLETE' });
  const resolved = await review(c, draft, 'confirm_crossing');
  assert.equal(resolved.read_status, 'provisional');
  await assert.rejects(exportHDL(resolved), /unresolved schematic/);
  const ir = await review(c, resolved, 'confirm_reading');
  assert.equal(ir.read_status, 'author-confirmed');
  const state = validateIRRevision(ir.revision_state);
  assert.deepEqual(
    state.history.map((e) => e.action),
    ['crossing-confirmation', 'reading-confirmation'],
  );
  assert.equal(state.history.at(-1).note, note);
  for (const backend of ['svg', 'schemdraw', 'circuitikz']) {
    const { report, svg, source } = await c.operate('render', ir, { backend });
    assert.deepEqual(
      report.components.map((c) => c.symbol_reference.refs[0]),
      ['IEEE91:5.1-11', 'IEEE91:5.1-3'],
    );
    assert.deepEqual(report.unresolved_crossings, []);
    assert.ok(report.crossings[0].user_confirmed);
    assert.doesNotMatch(svg, /UNRESOLVED CONNECTIVITY/);
    if (backend !== 'svg') assert.ok(source);
  }
  const result = await c.prove(ir, { style, contract, reference });
  assert.equal(result.source, (await exportHDL(ir)).source);
  assert.equal(result.verification.readback.status, 'PASS');
  assert.equal(result.verification.comparison.status, 'PASS');
  const mutant = await c.operate('verilog', ir, {
    style,
    contract,
    verify: { reference: reference.replace('A ^ B', 'A | B') },
  });
  assert.equal(mutant.verification.comparison.status, 'FAIL');
  assert.deepEqual(mutant.verification.comparison.counterexample.differentOutputs, ['SUM']);
  const { generated } = result.verification;
  if (proof) {
    assert.equal(generated.status, 'PROVED');
    assert.equal(generated.scope, 'diagram-export-reference');
    assert.ok(generated.certificate.goals.includes('Pins.bound'));
    assert.deepEqual(generated.certificate.axioms, []);
    await checkBinding(result, ir, { style, contract, reference });
    if (process.env.SCHEMATIC_READER_EVIDENCE === '1') {
      writeFileSync(file('reviewed.json'), JSON.stringify(state, null, 2) + '\n');
      writeFileSync(file('proof.json'), JSON.stringify(generated.certificate, null, 2) + '\n');
      writeFileSync(file('export.v'), result.source);
    }
  } else assert.equal(generated.status, 'UNAVAILABLE');
  const archived = validateIRRevision(JSON.parse(read('reviewed.json')));
  const expected = structuredClone(ir.revision_state.ir);
  expected.document_id = archived.ir.document_id;
  expected.provenance.reader.completed_at = archived.ir.provenance.reader.completed_at;
  assert.deepEqual(archived.ir, expected);
  assert.equal(result.source, read('export.v'));
  const certificate = JSON.parse(read('proof.json'));
  await checkBinding(
    {
      ...result,
      verification: {
        ...result.verification,
        generated: { status: 'PROVED', scope: 'diagram-export-reference', certificate },
      },
    },
    ir,
    { style, contract, reference },
  );
  const other = await session(t);
  await assert.rejects(other.operate('render', ir, { backend: 'schemdraw' }), {
    code: 'IR_CONFIRMATION_UNVERIFIED',
  });
  await assert.rejects(other.prove(ir, { style, contract, reference }), {
    code: 'IR_CONFIRMATION_UNVERIFIED',
  });
  const forged = structuredClone(ir);
  forged.revision_state.history.at(-1).note = 'another decision';
  await assert.rejects(exportHDL(forged), { code: 'IR_CONFIRMATION_UNVERIFIED' });
  const edited = structuredClone(ir);
  edited.interpretation.notes.push('changed after review');
  edited.revision_state = (await c.operate('validate', edited)).revision_state;
  await assert.rejects(exportHDL(edited), { code: 'IR_CONFIRMATION_UNVERIFIED' });
});

test('a Reader status, fresh revision or unmatched review note cannot authorize an unreviewed export', async (t) => {
  const c = await session(t);
  const ir = transcription();
  ir.observations.crossings = [];
  ir.uncertainties = [];
  for (const read_status of ['verified', 'author-confirmed', 'born-digital']) {
    const fake = { ...ir, read_status };
    fake.revision_state = (await c.operate('validate', fake)).revision_state;
    await assert.rejects(c.operate('verilog', fake, { style, contract }), {
      code: 'IR_CONFIRMATION_UNVERIFIED',
    });
  }
  for (const options of [{ note: '' }, { note: '  ' }, { note: 'a'.repeat(1001) }])
    await assert.rejects(review(c, ir, 'confirm_reading', options), {
      code: 'IR_EVIDENCE_REQUIRED',
    });
  for (const options of [
    { expectedHash: undefined },
    { expectedRevision: undefined },
    { expectedHash: '0'.repeat(64) },
    { expectedRevision: 1 },
  ])
    await assert.rejects(review(c, ir, 'confirm_reading', options), {
      code: 'IR_REVISION_CONFLICT',
    });
  for (const invalid of [{ source: { kind: 'generated' } }, { provenance: {} }])
    await assert.rejects(review(c, { ...ir, ...invalid }, 'confirm_reading'), {
      code: 'IR_PATCH_INVALID',
    });
  for (const change of [
    (x) => {
      x.components[0].pins_unobserved = ['VCC'];
    },
    (x) => {
      x.components[0].terminals.B = null;
    },
    (x) => {
      x.components[0].required_supply_pins = ['VCC'];
    },
    (x) => {
      x.components[0].power_unit_connections = { GND: null };
    },
    (x) => {
      x.uncertainties.push({ target: 'G1', question: 'XOR or OR?' });
    },
  ]) {
    const bad = structuredClone(ir);
    change(bad);
    await assert.rejects(review(c, bad, 'confirm_reading'), { code: 'IR_READING_INCOMPLETE' });
  }
  const reviewed = await review(c, ir, 'confirm_reading');
  assert.ok((await c.operate('verilog', reviewed, { style, contract })).source);
  const altered = structuredClone(reviewed);
  altered.components[0].type = 'logic_basic.or';
  altered.revision_state = (await c.operate('validate', altered)).revision_state;
  await assert.rejects(c.operate('verilog', altered, { style, contract }), {
    code: 'IR_CONFIRMATION_UNVERIFIED',
  });
});

const executablePath = process.env.SCHEMATIC_EDITOR_BROWSER;
const browserOptions = { skip: !executablePath, timeout: 45000 };

async function openReader(t, ir) {
  const { base, pairing } = await launch(t);
  const browser = await chromium.launch({ executablePath });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  await page.goto(base);
  await page.fill('#code', pairing);
  await page.click('#pair');
  await page.waitForSelector('#canvas svg');
  await page.setInputFiles('#file', {
    name: 'reader.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(ir)),
  });
  await page.locator('#crossings button').first().waitFor();
  return page;
}

async function preview(page, ports = contract) {
  await page.click('#hdlOpen');
  await page.fill('#hdlContract', JSON.stringify(ports));
  await page.selectOption('#hdlStyle', style);
  await page.click('#hdlPreview');
}

test(
  'switching styles while saving retains the revision, and a new file with the same ID resets the choices',
  browserOptions,
  async (t) => {
    const input = mixedAnswer();
    const page = await openReader(t, input);
    await page.selectOption('#preset', 'custom');
    const select = page.locator('#gateStyles [data-gate="G1"]');
    await select.selectOption('gbt');
    const { promise: sent, resolve: holding } = Promise.withResolvers();
    const { promise: ready, resolve: release } = Promise.withResolvers();
    await page.route(
      '**/api/documents',
      async (route) => {
        if (route.request().method() !== 'POST') return route.continue();
        const response = await route.fetch();
        holding();
        await ready;
        await route.fulfill({ response });
      },
      { times: 1 },
    );
    await page.click('#save');
    await sent;
    try {
      await select.selectOption('iec');
    } finally {
      release();
    }
    await page.locator('#state').filter({ hasText: 'r1' }).waitFor();
    assert.equal(await select.inputValue(), 'iec');
    const second = structuredClone(input);
    second.interpretation.notes.push('Another file');
    await page.setInputFiles('#file', {
      name: 'other.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(second)),
    });
    await page.waitForFunction(() => document.getElementById('title').value === 'other');
    assert.equal(await select.inputValue(), 'ieee');
  },
);

test(
  'the workbench retains three independent IEC/GB/T choices for a single sheet question',
  browserOptions,
  async (t) => {
    const page = await openReader(t, fanoutAnswer());
    page.on('dialog', (dialog) => dialog.accept(fanoutNote));
    const panel = page.locator('#crossings');
    for (const id of ['crossA', 'crossB']) {
      const row = panel.locator('div').filter({ hasText: id });
      await row.getByRole('button', { name: '断开' }).click();
      await row.filter({ hasText: 'disconnected' }).waitFor();
    }
    assert.deepEqual(
      await panel
        .locator('input[data-family]')
        .evaluateAll((boxes) => boxes.map((box) => box.dataset.family)),
      fanoutDecisions.keepFamilies,
    );
    assert.equal(await panel.getByRole('checkbox').count(), 8);
    for (const box of await panel.getByRole('checkbox').all()) await box.check();
    await panel.getByRole('button', { name: /Confirm reading/ }).click();
    await panel.locator('input[data-family]').first().waitFor({ state: 'detached' });
    await preview(page, fanoutGates().contract);
    await page.waitForSelector('#hdlDownload:enabled');
    const text = await page.inputValue('#hdlSource');
    assert.equal(text.match(/^  (xor|or|nor|and|nand) \(/gm)?.length, 5);
  },
);

test('a Reader glyph needs a unique symbol and a single gate owner', () => {
  const raw = mixedAnswer();
  const chip = raw.components[0];
  const match = () => observedSymbol(raw, chip);
  assert.equal(match(), raw.observations.symbols[0]);
  raw.observations.symbols.push({ id: chip.symbol_observation, glyph: 'different' });
  assert.equal(match(), undefined);
  raw.observations.symbols.pop();
  raw.components[1].symbol_observation = chip.symbol_observation;
  assert.equal(match(), undefined);
  delete chip.symbol_observation;
  assert.equal(match(), undefined);
});

test(
  'the workbench separates Reader observations from function checks and treats them as text',
  browserOptions,
  async (t) => {
    const input = mixedAnswer();
    const rawText = '<img src=x onerror="alert(1)">';
    input.observations.symbols[0].glyph = rawText;
    const page = await openReader(t, input);
    const panel = page.locator('#crossings');
    const cross = panel.locator('div').filter({ hasText: 'X1' });
    await cross.locator('summary').click();
    assert.match(await cross.innerText(), /X 形 \(1282, 306\).*圆点无.*跨线桥无/);
    assert.match(await cross.innerText(), /WA \/ Wbranch/);
    assert.ok((await cross.innerText()).includes(input.observations.crossings[1].reason));
    const tee = panel.locator('div').filter({ hasText: 'T1' });
    assert.match(await tee.innerText(), /T 形.*圆点有.*跨线桥无/);
    const items = panel.locator('label + details');
    assert.equal(await items.count(), 6);
    for (const [i, id] of ['S01579', 'S01580', 'S01574', 'S01576', 'S01567', 'S01566'].entries()) {
      const item = items.nth(i);
      await item.locator('summary').click();
      const text = await item.innerText();
      assert.ok(text.includes(input.observations.symbols[i].glyph));
      assert.ok(text.includes('IEC ' + id));
      assert.ok(text.includes([0, 1, 3].includes(i) ? '输出端有反相圆圈' : '输出端无反相圆圈'));
      assert.ok(
        text.includes(i === 0 || i === 3 || i === 5 ? '候选体系为 IEEE' : '候选体系为 IEC / GB/T'),
      );
    }
    assert.equal(await panel.locator('img').count(), 0);
    assert.equal(await panel.locator('input:checked').count(), 0);
  },
);

test(
  'mixed image requires separate gate and symbol-family acknowledgements in the workbench',
  browserOptions,
  async (t) => {
    const page = await openReader(t, mixedAnswer());
    page.on('dialog', (dialog) => dialog.accept(mixedNote));
    const panel = page.locator('#crossings');
    await panel
      .locator('div')
      .filter({ hasText: 'X1' })
      .getByRole('button', { name: '断开' })
      .click();
    await panel.filter({ hasText: 'disconnected' }).waitFor();
    const gates = panel.locator('input[data-gate]');
    const families = panel.locator('input[data-family]');
    assert.equal(await gates.count(), 6);
    assert.equal(await families.count(), 3);
    for (const box of await panel.getByRole('checkbox').all()) {
      assert.equal(await box.isChecked(), false);
      await box.check();
    }
    await panel.getByRole('button', { name: /Confirm reading/ }).click();
    await gates.first().waitFor({ state: 'detached' });
    await preview(page, mixedGates().contract);
    await page.waitForSelector('#hdlDownload:enabled');
    const text = await page.inputValue('#hdlSource');
    for (const gate of ['nand', 'nor', 'and', 'or', 'xor', 'not'])
      assert.ok(text.includes('  ' + gate + ' ('));
  },
);

test(
  'workbench exports the raw blind answer after per-gate review with mixed symbol styles',
  browserOptions,
  async (t) => {
    const raw = parseReaderResult(read('blind.txt'), 'isolated-codex-agent');
    const page = await openReader(t, raw);
    page.on('dialog', (dialog) => dialog.accept(note));
    const panel = page.locator('#crossings');
    const boxes = panel.getByRole('checkbox');
    assert.equal(await boxes.count(), 2);
    await panel.getByRole('button', { name: '断开' }).click();
    await panel.filter({ hasText: 'disconnected' }).waitFor();
    for (const box of await boxes.all()) {
      assert.equal(await box.isChecked(), false);
      await box.check();
    }
    await panel.getByRole('button', { name: /Confirm reading/ }).click();
    await boxes.first().waitFor({ state: 'detached' });
    const canvas = page.locator('#canvas svg');
    await page.selectOption('#preset', 'custom');
    await page.selectOption('#gateStyles [data-gate="G1"]', 'iec');
    assert.match(await canvas.textContent(), /=1/);
    assert.doesNotMatch(await canvas.textContent(), /&/);
    await page.selectOption('#gateStyles [data-gate="G2"]', 'gbt');
    assert.match(await canvas.textContent(), /&/);
    await page.selectOption('#gateStyles [data-gate="G2"]', 'ieee');
    const download = async (id) => {
      const pending = page.waitForEvent('download');
      await page.click(id);
      return readFileSync(await (await pending).path(), 'utf8');
    };
    const svg = await download('#svg');
    assert.match(svg, />=1<\/text>/);
    assert.doesNotMatch(svg, />&amp;<\/text>/);
    for (const backend of ['circuitikz', 'schemdraw']) {
      await page.selectOption('#backend', backend);
      assert.match(await download('#generate'), /=1/);
    }
    await page.selectOption('#preset', 'default');
    assert.doesNotMatch(await canvas.textContent(), /=1/);
    await preview(page);
    await page.waitForSelector('#hdlDownload:enabled');
    assert.equal(await page.inputValue('#hdlSource'), read('export.v'));
  },
);

test(
  'workbench review signs the current Reader revision after the last crossing',
  browserOptions,
  async (t) => {
    const page = await openReader(t, transcription());
    const panel = page.locator('#crossings');
    const reviewButton = panel.getByRole('button', { name: /Confirm reading/ });
    page.on('dialog', (dialog) => dialog.accept(note));
    await panel.getByRole('button', { name: '断开' }).click();
    await panel.filter({ hasText: 'disconnected' }).waitFor();
    await reviewButton.click();
    await reviewButton.waitFor({ state: 'detached' });
    await preview(page);
    await page.waitForSelector('#hdlDownload:enabled');
    assert.equal(await page.inputValue('#hdlSource'), read('export.v'));
  },
);

test(
  'a new browser session can review and export a previously confirmed image without crossings',
  browserOptions,
  async (t) => {
    const ir = transcription();
    ir.observations.crossings = [];
    ir.uncertainties = [];
    const prior = await review(await session(t), ir, 'confirm_reading');
    const page = await openReader(t, prior);
    await preview(page);
    await page.locator('#hdlError').filter({ hasText: /./ }).waitFor();
    assert.ok(await page.isDisabled('#hdlDownload'));
    await page.click('#hdlClose');
    await page.click('#ir');
    const edited = JSON.parse(await page.inputValue('#raw'));
    edited.interpretation.notes.push('Checked in the new session');
    await page.fill('#raw', JSON.stringify(edited));
    await page.click('#apply');
    await page.locator('#json').waitFor({ state: 'hidden' });
    const reviewAgain = page.getByRole('button', { name: /Review again/ });
    const newNote = 'Test fixture reviewed in the new session';
    page.once('dialog', (d) => d.accept(newNote));
    const response = page.waitForResponse(
      (r) =>
        r.url().endsWith('/api/operate') && r.request().postDataJSON().action === 'confirm_reading',
    );
    await reviewAgain.click();
    const result = await (await response).json();
    assert.ok(result.ok, result.error?.message);
    const state = validateIRRevision(result.data.revision_state);
    assert.deepEqual(state.ir.interpretation, edited.interpretation);
    assert.deepEqual(
      state.history.map((x) => x.note),
      [newNote],
    );
    await preview(page);
    await page.waitForSelector('#hdlDownload:enabled');
    const download = page.waitForEvent('download');
    await page.click('#hdlDownload');
    assert.equal(readFileSync(await (await download).path(), 'utf8'), read('export.v'));
  },
);

test('a valid hash chain from a different reviewer does not count as a session decision', async (t) => {
  const client = await session(t);
  const approved = await review(client, transcription(), 'confirm_crossing');
  const forged = structuredClone(approved);
  forged.revision_state.history[0].note = 'not a session decision';
  const checked = await client.operate('validate', forged);
  assert.equal(checked.revision_state.revision, 0);
  const readingConfirmation = {
    expectedRevision: 1,
    expectedHash: forged.revision_state.hash,
    note,
  };
  await assert.rejects(client.operate('confirm_reading', forged, { readingConfirmation }), {
    code: 'IR_REVISION_CONFLICT',
  });
  const current = await review(client, forged, 'confirm_reading');
  assert.deepEqual(
    current.revision_state.history.map((x) => x.action),
    ['reading-confirmation'],
  );
  const other = await session(t);
  const { revision_state: _prior, ...draft } = current;
  draft.read_status = 'provisional';
  await assert.rejects(review(other, draft, 'confirm_reading'), {
    code: 'IR_CONFIRMATION_UNVERIFIED',
  });
  const reviewed = await review(other, draft, 'confirm_crossing');
  assert.equal(reviewed.revision_state.revision, 1);
  assert.equal((await review(other, reviewed, 'confirm_reading')).read_status, 'author-confirmed');
});

test('only the current decisions for each crossing in this document are accepted', async (t) => {
  const client = await session(t);
  const ir = transcription();
  ir.observations.crossings.push({ ...ir.observations.crossings[0], id: 'x2', xy: [101, 200] });
  ir.uncertainties.push({ target: 'x2', question: 'Other crossing?' });
  const one = await review(client, ir, 'confirm_crossing');
  await assert.rejects(review(client, one, 'confirm_reading'), { code: 'IR_READING_INCOMPLETE' });
  const both = await review(client, one, 'confirm_crossing', { crossingId: 'x2' });
  const approved = await review(client, both, 'confirm_reading');
  await review(client, transcription(), 'confirm_crossing');
  assert.ok((await client.operate('verilog', approved, { style, contract })).source);
  const changed = await review(client, approved, 'confirm_crossing');
  assert.equal(changed.read_status, 'provisional');
  await assert.rejects(client.operate('verilog', approved, { style, contract }), {
    code: 'IR_CONFIRMATION_UNVERIFIED',
  });
});
