import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createService } from '../apps/server/index.js';
import { createOperations } from '../packages/protocol/operations.js';
import { parseCommandLine } from '../packages/protocol/protocol.js';

const fixture = (file) => fileURLToPath(new URL('../docs/evidence/' + file, import.meta.url));
const adder = fixture('multistage/adder/input.ir.json');
const ports = fixture('hdl/adder/interface.json');
const ir = JSON.parse(readFileSync(adder));
const contract = JSON.parse(readFileSync(ports));

test('verilog operation validates the interface and never runs the result', async () => {
  const { operate } = createOperations({});
  for (const style of ['assign', 'structural']) {
    const result = await operate({ action: 'verilog', ir, options: { style, contract } });
    const command = parseCommandLine(
      JSON.stringify({ action: 'verilog', ir, options: { style, contract } }),
    );
    assert.deepEqual(await operate(command), result);
    assert.ok(result.ok, result.error?.message);
    const { source, nodes, origins, source_execution } = result.data;
    assert.equal(source_execution, 'not-executed');
    const line = source.split('\n')[nodes['U3.A'].line - 1];
    assert.match(
      line,
      style === 'assign' ? /assign U3_A = ~\(U1_A & U2_A\)/ : /nand \(U3_A, U1_A, U2_A\)/,
    );
    assert.equal(origins['U3.A'].pins.Y, '3');
  }
  const valid = { style: 'assign', contract };
  for (const options of [
    { style: 'assign' },
    { style: 'vhdl', contract },
    { ...valid, execute: true },
    { ...valid, contract: { ...contract, unused: [] } },
    { ...valid, contract: { ...contract, outputs: ['NC0'] } },
  ]) {
    const result = await operate({ action: 'verilog', ir, options });
    assert.equal(result.ok, false);
    assert.equal(result.data, undefined);
  }
  const unreviewed = {
    ...ir,
    source: { kind: 'photo' },
    read_status: 'author-confirmed',
    interpretation: { ...ir.interpretation, convention_verified: true },
  };
  const rejected = await operate({ action: 'verilog', ir: unreviewed, options: valid });
  assert.equal(rejected.error.code, 'IR_CONFIRMATION_UNVERIFIED');
  const { data } = await operate({ action: 'validate', ir: unreviewed });
  assert.ok(data.revision_state);
  const forged = await operate({
    action: 'verilog',
    ir: { ...unreviewed, revision_state: data.revision_state },
    options: valid,
  });
  assert.equal(forged.error.code, 'IR_CONFIRMATION_UNVERIFIED');
});

test('only the confirming session can export a resolved crossing with its audit history', async () => {
  const example = JSON.parse(
    readFileSync(
      new URL('../spec/dsh-schematic-spec/examples/ambiguous-crossing.ir.json', import.meta.url),
    ),
  );
  const photo = structuredClone(ir);
  photo.source = example.source;
  photo.read_status = 'author-confirmed';
  photo.observations.crossings = [
    { ...example.observations.crossings[0], wire_a: 'w_a', wire_b: 'w_b' },
  ];
  photo.uncertainties = example.uncertainties;
  const { operate } = createOperations({});
  const state = (await operate({ action: 'validate', ir: photo })).data.revision_state;
  const confirmed = await operate({
    action: 'confirm_crossing',
    ir: photo,
    options: {
      crossingConfirmation: {
        crossingId: 'x1',
        expectedHash: state.hash,
        expectedRevision: state.revision,
        resolution: 'disconnected',
        note: 'no junction',
        evidence: { kind: 'user-confirmation', note: 'no junction' },
      },
    },
  });
  assert.ok(confirmed.ok, confirmed.error?.message);
  const request = {
    action: 'verilog',
    ir: { ...confirmed.data.ir, revision_state: confirmed.data.revision_state },
    options: { contract, style: 'assign' },
  };
  const result = await operate(request);
  assert.ok(result.ok, result.error?.message);
  assert.equal(
    (await createOperations({}).operate(request)).error.code,
    'IR_CONFIRMATION_UNVERIFIED',
  );
});

const executablePath = process.env.SCHEMATIC_EDITOR_BROWSER;
test(
  'Web Verilog previews, locates the carry driver, and downloads the displayed bytes',
  {
    skip: !executablePath,
    timeout: 120000,
  },
  async (t) => {
    const { server, pairing } = createService();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => {
      server.closeAllConnections();
      server.close();
    });
    const browser = await chromium.launch({ executablePath });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('http://127.0.0.1:' + server.address().port);
    await page.fill('#code', pairing);
    await page.click('#pair');
    await page.waitForSelector('#canvas svg');
    await page.setInputFiles('#file', adder);
    await page.waitForFunction(() => document.querySelector('#title').value === 'input.ir');
    await page.click('#hdlOpen');
    await page.click('#hdlPreview');
    assert.match(await page.textContent('#hdlError'), /接口 JSON/);
    await page.fill('#hdlContract', '{"module":"x","module":"y"}');
    await page.click('#hdlPreview');
    assert.match(await page.textContent('#hdlError'), /JSON/);
    assert.ok(await page.isDisabled('#hdlDownload'));

    await page.setInputFiles('#hdlFile', ports);
    await page.waitForFunction(() =>
      document.querySelector('#hdlContract').value.includes('adder'),
    );
    for (const style of ['assign', 'structural']) {
      await page.selectOption('#hdlStyle', style);
      assert.ok(await page.isDisabled('#hdlDownload'));
      assert.equal(await page.inputValue('#hdlSource'), '');
      await page.click('#hdlPreview');
      await page.waitForSelector('#hdlDownload:enabled');
      const source = await page.inputValue('#hdlSource');
      const option = page.locator('#hdlLocation option').filter({ hasText: 'U3.A' });
      assert.match(await option.textContent(), /1=NAB.*2=NXC.*3=COUT/);
      await page.selectOption('#hdlLocation', await option.getAttribute('value'));
      const line = await page
        .locator('#hdlSource')
        .evaluate((e) => e.value.slice(e.selectionStart, e.selectionEnd));
      assert.match(line, style === 'assign' ? /assign U3_A/ : /nand \(U3_A,/);
      const [file] = await Promise.all([page.waitForEvent('download'), page.click('#hdlDownload')]);
      assert.ok(file.suggestedFilename().endsWith('.' + style + '.v'));
      assert.equal(readFileSync(await file.path(), 'utf8'), source);
    }
    await page.setViewportSize({ width: 375, height: 740 });
    assert.ok(await page.locator('#hdl').evaluate((el) => el.scrollWidth <= el.clientWidth));
    await page.fill('#hdlContract', '{}');
    assert.equal(await page.inputValue('#hdlSource'), '');
    assert.ok(await page.isDisabled('#hdlDownload'));
    await page.click('#hdlPreview');
    await page.waitForSelector('#hdlError:not(:empty)');
    assert.ok(await page.isDisabled('#hdlDownload'));
    await page.click('#hdlClose');
    assert.deepEqual(errors, []);
  },
);
