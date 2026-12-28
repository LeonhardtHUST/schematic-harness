import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { createService } from '../../apps/server/index.js';
import { createClient } from '../../packages/client/index.js';
import { parseReaderResult } from '../../packages/reader/index.js';
import { validateIRRevision } from '../../packages/core/ir-lifecycle.js';
import { checkBinding } from '../../packages/workbench/verification.js';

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

// This projection is specific to the two reviewed abstract gates. Do not
// discard unobserved pins on packaged devices or on arbitrary Reader output.
function transcription() {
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

async function preview(page) {
  await page.click('#hdlOpen');
  await page.fill('#hdlContract', JSON.stringify(contract));
  await page.selectOption('#hdlStyle', style);
  await page.click('#hdlPreview');
}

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
