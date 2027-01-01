import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { createService } from '../../apps/server/index.js';
import { createClient } from '../../packages/client/index.js';
import { importVerilog } from '../../packages/hdl/import.js';
import { candidate, compileProof, replayProof } from '../../packages/hdl/proof.js';
import { createOperations } from '../../packages/protocol/operations.js';
import { checkBinding } from '../../packages/workbench/verification.js';

const reference = readFileSync(
  new URL('../../docs/evidence/hdl/frontend/user.v', import.meta.url),
  'utf8',
);
const { ir, contract } = importVerilog(reference, 'gates');
const style = 'structural';
const fixture = (name) =>
  readFileSync(new URL('../../docs/evidence/' + name, import.meta.url), 'utf8');
test('only an omitted diagram implies self-readback, and unexpected proof files fail before Lean', async () => {
  assert.throws(() => candidate(reference, null));
  assert.throws(() => candidate(reference, undefined, null));
  assert.throws(() => candidate(reference.replace('sample_enable', 'a'.repeat(257))), /256/);
  await assert.rejects(
    compileProof({ ...candidate(reference), 'reference.v': reference }),
    /reference binding/,
  );
});
test('the workbench rejects a certificate copied from a different export or assigned the wrong scope', async () => {
  const options = { style, contract, reference };
  const { data } = await createOperations({}).operate({
    action: 'verilog',
    ir,
    options: { style, contract, verify: { reference } },
  });
  const original = JSON.parse(fixture('hdl/frontend/saved.proof.json'));
  const proof = { status: 'PROVED', scope: 'diagram-export-reference', certificate: original };
  data.verification.generated = proof;
  await checkBinding(data, ir, options);
  for (const change of [
    { scope: 'diagram-export' },
    { certificate: JSON.parse(fixture('hdl/frontend/edge.proof.json')) },
    { certificate: { ...original, axioms: ['sorryAx'] } },
    { certificate: { ...original, goals: ['UserCircuit.correct'] } },
    {
      certificate: {
        ...original,
        hashes: { ...original.hashes, 'Audit.lean': original.hashes['Lexer.lean'] },
      },
    },
    { certificate: { ...original, outputs: [], complete: true } },
    { certificate: { ...original, hashes: { ...original.hashes, 'candidate.json': 'unrelated' } } },
    { certificate: { ...original, reference: reference + ' ' } },
  ]) {
    data.verification.generated = { ...proof, ...change };
    await assert.rejects(checkBinding(data, ir, options), /证书/);
  }
  data.verification.generated = proof;
  data.logic.nodes.reverse();
  await assert.rejects(checkBinding(data, ir, options), /证书/);
});
async function launch(t, lean) {
  const { server, pairing } = createService({ lean });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const client = createClient(base);
  await client.pair(pairing);
  return { client, base, pairing };
}

test('proof requests retain document, reader, scope and option checks without a local Lean toolchain', async (t) => {
  const { client, base, pairing } = await launch(t, false);
  const options = { style, contract, reference };
  assert.deepEqual((await client.prove(ir, options)).verification.generated, {
    status: 'UNAVAILABLE',
  });
  const note = createClient(base);
  await note.pair(pairing, 'siyuan');
  assert.equal((await note.prove(ir, options)).verification.generated.status, 'UNAVAILABLE');
  await assert.rejects(client.prove(ir, { ...options, lean: 'inject' }), {
    code: 'INVALID_REQUEST',
  });
  const unreviewed = {
    ...ir,
    source: { kind: 'photo' },
    read_status: 'author-confirmed',
    interpretation: { ...ir.interpretation, convention_verified: true },
  };
  await assert.rejects(client.prove(unreviewed, options), { code: 'IR_CONFIRMATION_UNVERIFIED' });
  const row = await client.save({ title: 'dynamic', project: { ir } });
  const dsh = createClient(base);
  await dsh.pair((await client.call('invite', { id: row.id })).code, 'dsh');
  const request = { ...options, revision: 1, prove: true };
  await assert.rejects(dsh.prove(ir, options), { code: 'DOCUMENT_ONLY' });
  await assert.rejects(dsh.verifyDocument(row.id, { ...request, ir }), { code: 'INVALID_REQUEST' });
  await assert.rejects(dsh.verifyDocument(row.id, { ...request, prove: 'true' }), {
    code: 'INVALID_REQUEST',
  });
  const saved = await dsh.verifyDocument(row.id, request);
  assert.equal(saved.verification.generated.status, 'UNAVAILABLE');
  assert.equal(saved.verification.proof.status, 'UNMATCHED');
  await client.save({ id: row.id, project: row.project, title: 'changed', revision: 1 });
  await assert.rejects(dsh.verifyDocument(row.id, request), { code: 'REVISION_CONFLICT' });
});

const enabled = process.env.SCHEMATIC_TEST_PROOF === '1';
const executablePath = process.env.SCHEMATIC_EDITOR_BROWSER;
test(
  'an explicit crossing review unlocks a draft proof with byte-exact BOM reference',
  { skip: !enabled || !executablePath, timeout: 300000 },
  async (t) => {
    const { base, pairing } = await launch(t);
    const browser = await chromium.launch({ executablePath });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1460, height: 1024 } });
    await page.goto(base);
    await page.fill('#code', pairing);
    await page.click('#pair');
    await page.waitForSelector('#canvas svg');
    const photo = JSON.parse(fixture('multistage/adder/input.ir.json'));
    const example = JSON.parse(
      readFileSync(
        new URL(
          '../../spec/dsh-schematic-spec/examples/ambiguous-crossing.ir.json',
          import.meta.url,
        ),
      ),
    );
    photo.source = example.source;
    photo.read_status = 'author-confirmed';
    photo.observations.crossings = [
      { ...example.observations.crossings[0], wire_a: 'w_a', wire_b: 'w_b' },
    ];
    photo.uncertainties = example.uncertainties;
    await page.setInputFiles('#file', {
      name: 'review.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(photo)),
    });
    const crossing = page.locator('#crossings').getByRole('button', { name: '断开', exact: true });
    await crossing.waitFor();
    async function preview() {
      await page.click('#hdlOpen');
      await page.fill('#hdlContract', fixture('hdl/adder/interface.json'));
      await page.selectOption('#hdlStyle', 'assign');
      await page.setInputFiles('#hdlReference', {
        name: 'ref.v',
        mimeType: 'text/plain',
        buffer: Buffer.from('\uFEFF' + fixture('hdl/adder/assign.v')),
      });
      await page.locator('#hdlReferenceName').filter({ hasText: 'ref.v' }).waitFor();
      await page.click('#hdlPreview');
    }
    await preview();
    await page.locator('#hdlError').filter({ hasText: /./ }).waitFor();
    assert.ok(await page.isDisabled('#hdlDownload'));
    assert.ok(await page.isHidden('#hdlProofDownload'));
    await page.click('#hdlClose');
    page.once('dialog', (d) => d.accept('Test fixture, wires cross without a junction'));
    await crossing.click();
    await page.locator('#crossings').filter({ hasText: 'disconnected' }).waitFor();
    await preview();
    await page.waitForSelector('#hdlProofDownload:visible', { timeout: 180000 });
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#hdlProofDownload'),
    ]);
    const record = JSON.parse(readFileSync(await file.path()));
    assert.equal(record.reference, '\uFEFF' + fixture('hdl/adder/assign.v'));
    assert.equal(record.source, fixture('hdl/adder/assign.v'));
    assert.deepEqual(record.axioms, []);
    if (process.env.SCHEMATIC_PROOF_EVIDENCE) {
      const dir = process.env.SCHEMATIC_PROOF_EVIDENCE;
      await page.locator('#hdl').screenshot({ path: join(dir, 'review.png') });
      writeFileSync(join(dir, 'review.proof.json'), JSON.stringify(record, null, 2) + '\n', {
        flag: 'wx',
      });
    }
  },
);
test(
  'the browser proves an uncatalogued saved diagram automatically, downloads it and invalidates stale results',
  { skip: !enabled || !executablePath, timeout: 300000 },
  async (t) => {
    const { base, pairing } = await launch(t);
    const browser = await chromium.launch({ executablePath });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1460, height: 1024 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(base);
    await page.fill('#code', pairing);
    await page.click('#pair');
    await page.waitForSelector('#canvas svg');
    await page.click('#hdlRead');
    await page.fill('#hdlText', reference);
    await page.selectOption('#hdlMode', 'gates');
    await page.click('#hdlApply');
    await page.waitForSelector('#hdlInput', { state: 'hidden' });
    await page.click('#save');
    await page.locator('#state').filter({ hasText: 'r1' }).waitFor();
    await page.click('#hdlOpen');
    await page.selectOption('#hdlStyle', style);
    await page.click('#hdlPreview');
    await page.waitForSelector('#hdlDownload:enabled');
    assert.match(await page.textContent('#hdlChecks'), /未匹配/);
    await page.waitForFunction(
      () => {
        const text = document.getElementById('hdlProofStatus').textContent;
        return text && !text.includes('正在');
      },
      null,
      { timeout: 180000, polling: 500 },
    );
    assert.match(await page.textContent('#hdlProofStatus'), /已证明图稿、导出和参考等价/);
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#hdlProofDownload'),
    ]);
    const record = JSON.parse(readFileSync(await file.path()));
    assert.equal(record.source, await page.inputValue('#hdlSource'));
    assert.equal(record.reference, reference);
    assert.deepEqual(record.axioms, []);
    assert.ok(record.goals.includes('UserCircuit.correct'));
    if (process.env.SCHEMATIC_PROOF_EVIDENCE) {
      const dir = process.env.SCHEMATIC_PROOF_EVIDENCE;
      await page.locator('#hdl').screenshot({ path: join(dir, 'saved.png') });
      writeFileSync(join(dir, 'saved.proof.json'), JSON.stringify(record, null, 2) + '\n', {
        flag: 'wx',
      });
    }
    await page.selectOption('#hdlStyle', 'assign');
    assert.ok(await page.isHidden('#hdlProofDownload'));
    assert.equal(await page.textContent('#hdlProofStatus'), '');
    await page.click('#hdlPreview');
    await page.waitForSelector('#hdlDownload:enabled');
    await page.selectOption('#hdlStyle', style);
    await page.waitForFunction(() => document.getElementById('hdlProofStatus').textContent === '');
    assert.ok(await page.isHidden('#hdlProofDownload'));
    assert.deepEqual(errors, []);
    await replayProof(record);
    await assert.rejects(
      replayProof({ ...record, source: record.source + '// changed' }),
      /binding changed/,
    );
  },
);
