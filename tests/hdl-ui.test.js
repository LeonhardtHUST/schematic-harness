import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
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
async function openWorkbench(t) {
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
  t.after(() => assert.deepEqual(errors, []));
  await page.goto('http://127.0.0.1:' + server.address().port);
  await page.fill('#code', pairing);
  await page.click('#pair');
  await page.waitForSelector('#canvas svg');
  return page;
}

test(
  'Web Verilog previews, locates the carry driver, and downloads the displayed bytes',
  {
    skip: !executablePath,
    timeout: 120000,
  },
  async (t) => {
    const page = await openWorkbench(t);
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
    assert.ok(await page.isDisabled('#hdlSaveContract'));
    await page.click('#hdlPreview');
    await page.waitForSelector('#hdlError:not(:empty)');
    assert.ok(await page.isDisabled('#hdlDownload'));
    await page.click('#hdlClose');
  },
);

test(
  'automatic and manual scalar references bind the same BOM and CRLF bytes until edited',
  { skip: !executablePath, timeout: 120000 },
  async (t) => {
    const page = await openWorkbench(t);
    const body = readFileSync(fixture('hdl/examples/half.v'), 'utf8').replaceAll('\r\n', '\n');
    const buffer = Buffer.from('\uFEFF' + body.replaceAll('\n', '\r\n'));
    const file = { name: 'half.v', mimeType: 'text/plain', buffer };
    const check = async (bytes) => {
      await page.click('#hdlPreview');
      await page.waitForSelector('#hdlReceipt');
      const [saved] = await Promise.all([page.waitForEvent('download'), page.click('#hdlReceipt')]);
      const report = JSON.parse(readFileSync(await saved.path()));
      assert.equal(report.comparison.status, 'PASS');
      assert.equal(
        report.binding.referenceSha256,
        createHash('sha256').update(bytes).digest('hex'),
      );
    };
    for (const edit of [false, true]) {
      await page.click('#hdlRead');
      await page.setInputFiles('#hdlVFile', file);
      await page.waitForFunction(() =>
        document.querySelector('#hdlText').value.startsWith('module half'),
      );
      assert.equal(await page.inputValue('#hdlText'), body);
      await page.selectOption('#hdlMode', 'gates');
      const updated = body + '// user edit\n';
      if (edit) {
        await page.fill('#hdlText', updated);
        page.once('dialog', (d) => d.accept());
      }
      await page.click('#hdlApply');
      await page.waitForSelector('#hdlInput', { state: 'hidden' });
      await page.click('#hdlOpen');
      await check(edit ? updated : buffer);
      await page.setInputFiles('#hdlReference', file);
      await page.locator('#hdlReferenceName').filter({ hasText: 'half.v' }).waitFor();
      await check(buffer);
      await page.click('#hdlClose');
    }
  },
);

test(
  'Web imports scalar .v as packages and gates, links origins, and clears stale contracts',
  { skip: !executablePath, timeout: 120000 },
  async (t) => {
    const page = await openWorkbench(t);
    const original = await page.inputValue('#title');
    await page.click('#hdlRead');
    await page.setViewportSize({ width: 375, height: 740 });
    assert.ok(await page.locator('#hdlInput').evaluate((el) => el.scrollWidth <= el.clientWidth));
    await page.fill('#hdlText', 'module m(input A,output Y);\nassign Y=X;\nendmodule');
    await page.click('#hdlApply');
    await page.waitForSelector('#hdlInputError:not(:empty)');
    assert.match(await page.textContent('#hdlInputError'), /^2:10 .*X/);
    assert.equal(
      await page
        .locator('#hdlText')
        .evaluate((e) => e.value.slice(e.selectionStart, e.selectionEnd)),
      'X',
    );
    assert.equal(await page.inputValue('#title'), original);
    await page.setViewportSize({ width: 1440, height: 960 });
    for (const mode of ['packages', 'gates']) {
      if (mode === 'gates') {
        await page.click('#hdlRead');
        assert.equal(await page.inputValue('#hdlText'), '');
        page.once('dialog', (d) => d.accept());
      }
      await page.setInputFiles('#hdlVFile', fixture('hdl/examples/half.v'));
      await page.waitForFunction(() =>
        document.querySelector('#hdlText').value.startsWith('module half'),
      );
      await page.selectOption('#hdlMode', mode);
      await page.click('#hdlApply');
      await page.waitForSelector('#hdlInput', { state: 'hidden' });
      assert.equal(await page.inputValue('#title'), 'half');
      assert.match(await page.textContent('#result'), /逻辑核对通过/);
      assert.match(await page.textContent('#state'), /未保存/);
      await page.click('#hdlOpen');
      assert.equal(await page.inputValue('#hdlSource'), '');
      const [saved] = await Promise.all([
        page.waitForEvent('download'),
        page.click('#hdlSaveContract'),
      ]);
      assert.equal(saved.suggestedFilename(), 'half.interface.json');
      const data = JSON.parse(readFileSync(await saved.path()));
      assert.equal(data.module, 'half');
      assert.deepEqual(data.outputs, ['COUT', 'SUM']);
      assert.equal(data.unused.length, mode === 'gates' ? 0 : 6);
      await page.click('#hdlPreview');
      await page.waitForSelector('#hdlDownload:enabled');
      const unit = mode === 'gates' ? 'G1' : 'U1.A';
      const option = page.locator('#hdlLocation option').filter({ hasText: unit });
      assert.match(await option.textContent(), /原文 2:16/);
      assert.match(await page.inputValue('#hdlSource'), / = A \^ B;/);
      await page.click('#hdlClose');
    }
    page.once('dialog', (d) => d.accept());
    await page.click('#new');
    await page.click('#hdlOpen');
    assert.equal(await page.inputValue('#hdlContract'), '');
    assert.equal(await page.inputValue('#hdlSource'), '');
    assert.ok(await page.isDisabled('#hdlSaveContract'));
    assert.ok(await page.isDisabled('#hdlDownload'));
  },
);

test(
  'An inconclusive comparison, late response or cancelled discard leaves the old drawing intact',
  { skip: !executablePath, timeout: 120000 },
  async (t) => {
    const page = await openWorkbench(t);
    const title = await page.inputValue('#title');
    await page.click('#hdlRead');
    await page.fill('#hdlText', readFileSync(fixture('hdl/examples/half.v'), 'utf8'));
    const api = '**/api/operate';
    await page.route(
      api,
      (route) => route.fulfill({ json: { ok: true, data: { status: 'UNKNOWN' } } }),
      { times: 1 },
    );
    await page.click('#hdlApply');
    await page.waitForSelector('#hdlInputError:not(:empty)');
    assert.match(await page.textContent('#hdlInputError'), /核对未通过/);
    assert.equal(await page.inputValue('#title'), title);

    const hold = Promise.withResolvers();
    await page.route(
      api,
      async (route) => {
        const response = await route.fetch();
        await hold.promise;
        await route.fulfill({ response });
      },
      { times: 1 },
    );
    const [request] = await Promise.all([page.waitForRequest(api), page.click('#hdlApply')]);
    assert.equal(Object.hasOwn(request.postDataJSON(), 'ir'), false);
    await page.fill('#hdlText', 'module replacement');
    const delivered = page.waitForResponse(api);
    hold.resolve();
    assert.equal((await (await delivered).json()).data.status, 'PASS');
    await page.click('#hdlCancel');
    assert.equal(await page.inputValue('#title'), title);

    await page.fill('#title', '未保存的工作');
    await page.click('#hdlRead');
    await page.fill('#hdlText', readFileSync(fixture('hdl/examples/half.v'), 'utf8'));
    page.once('dialog', (d) => d.dismiss());
    await page.click('#hdlApply');
    await page.waitForSelector('#hdlApply:enabled');
    assert.equal(await page.inputValue('#title'), '未保存的工作');
    assert.ok(await page.isVisible('#hdlInput'));
  },
);

test('interactive import rejects excessive gate expansion before rendering', async () => {
  const { operate } = createOperations({});
  for (const [mode, count] of [
    ['gates', 101],
    ['packages', 401],
    ['packages', 1500],
  ]) {
    const source =
      'module m(input A,output Y); assign Y=' +
      Array(count + 1)
        .fill('A')
        .join(' & ') +
      '; endmodule';
    const result = await operate({ action: 'import_verilog', options: { mode, source } });
    assert.equal(result.ok, false);
    assert.match(result.error.message, /100 个器件/);
  }
});

test(
  'long Verilog names retain their full interface and save under a bounded document title',
  { skip: !executablePath, timeout: 120000 },
  async (t) => {
    const page = await openWorkbench(t);
    const name = 'm'.repeat(130);
    await page.click('#hdlRead');
    await page.fill('#hdlText', 'module ' + name + '(input A,output Y); assign Y=~A; endmodule');
    await page.click('#hdlApply');
    await page.waitForSelector('#hdlInput', { state: 'hidden' });
    assert.equal(await page.inputValue('#title'), name.slice(0, 120));
    await page.click('#hdlOpen');
    assert.equal(JSON.parse(await page.inputValue('#hdlContract')).module, name);
    await page.click('#hdlClose');
    await page.click('#save');
    await page.waitForFunction(() => document.querySelector('#state').textContent.includes('r1'));
    await page.reload();
    await page.waitForFunction(() => document.querySelector('#state').textContent.includes('r1'));
    assert.equal(await page.inputValue('#title'), name.slice(0, 120));
  },
);

test(
  'embedded Verilog diagram survives the SiYuan plugin asset writer and reopen',
  { skip: !executablePath, timeout: 120000 },
  async (t) => {
    const { server, pairing } = createService();
    const host = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<!doctype html><body><div id="tab" style="height:850px"></div></body>');
    });
    for (const s of [server, host]) {
      s.listen(0, '127.0.0.1');
      await once(s, 'listening');
      t.after(() => {
        s.closeAllConnections();
        s.close();
      });
    }
    const origin = (s) => 'http://127.0.0.1:' + s.address().port;
    const browser = await chromium.launch({ executablePath });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    await page.goto(origin(host));
    // Real plugin mount, messages, SVG sanitizer and project serialization.
    // Replace the notebook and its file API with a local in-memory adapter.
    await page.evaluate(() => {
      window.assets = {};
      window.errors = [];
      window.fetch = async (url, { body }) => {
        if (url === '/api/file/putFile')
          window.assets[body.get('path')] = await body.get('file').text();
        else if (url === '/api/file/getFile')
          return Response.json(JSON.parse(window.assets[JSON.parse(body).path]));
        else if (url === '/api/block/insertBlock') {
          window.markdown = JSON.parse(body).data;
          return Response.json({
            code: 0,
            data: [{ doOperations: [{ id: '20261221111111-abcde13' }] }],
          });
        } else throw Error(url);
        return Response.json({ code: 0 });
      };
      window.tabData = { id: '20261221111111-abcde12', source: null };
      window.require = () => ({ Plugin: class {}, showMessage: (s) => window.errors.push(s) });
      window.module = {};
    });
    const plugin = readFileSync(new URL('../plugins/siyuan/plugin.cjs', import.meta.url), 'utf8');
    await page.addScriptTag({ content: plugin.replace('http://127.0.0.1:47831', origin(server)) });
    const open = async () => {
      await page.evaluate(() => {
        window.testTab?.cleanup();
        window.testTab = { element: document.querySelector('#tab'), data: window.tabData };
        window.mount(window.testTab);
      });
      const frame = page.frameLocator('iframe');
      await frame.locator('#code').fill(pairing);
      await frame.locator('#pair').click();
      await frame.locator('#canvas svg').waitFor();
      return frame;
    };
    const frame = await open();
    await frame.locator('#hdlRead').click();
    await frame.locator('#hdlText').fill(readFileSync(fixture('hdl/examples/mixed.v'), 'utf8'));
    await frame.locator('#hdlMode').selectOption('gates');
    await frame.locator('#hdlApply').click();
    await frame.locator('#hdlInput').waitFor({ state: 'hidden' });
    await frame.locator('#hdlOpen').click();
    const portText = await frame.locator('#hdlContract').inputValue();
    await frame.locator('#hdlPreview').click();
    await frame.locator('#hdlDownload:enabled').waitFor();
    const first = await frame.locator('#hdlSource').inputValue();
    await frame.locator('#hdlClose').click();
    await frame.locator('#save').click();
    await page.waitForFunction(() => window.markdown || window.errors.length);
    const { assets, markdown, errors } = await page.evaluate(() => ({
      assets: window.assets,
      markdown: window.markdown,
      errors: window.errors,
    }));
    assert.deepEqual(errors, []);
    const saved = Object.entries(assets);
    assert.equal(saved.length, 2);
    for (const [path] of saved) assert.ok(markdown.includes(path.slice('/data/'.length)));
    const svg = saved.find(([name]) => name.endsWith('.svg'))[1];
    assert.match(svg, /fill="#fff"/);
    assert.match(svg, /G6/);
    const [path, json] = saved.find(([name]) => name.endsWith('.schematic.json'));
    const project = JSON.parse(json);
    assert.equal(project.ir.components.length, 6);
    assert.equal(project.layout.parts.length, 6);
    const digest = (text) =>
      createHash('sha256')
        .update(JSON.stringify([project.ir, text]))
        .digest('hex');
    assert.deepEqual(project.verilog, { text: portText, sha256: digest(portText) });
    const reopened = await open();
    await reopened.locator('#hdlOpen').click();
    assert.equal(await reopened.locator('#hdlContract').inputValue(), portText);
    assert.ok(await reopened.locator('#hdlSaveContract').isDisabled());
    assert.ok(await reopened.locator('#hdlDownload').isDisabled());
    assert.equal(await reopened.locator('#hdlSource').inputValue(), '');
    await reopened.locator('#hdlPreview').click();
    await reopened.locator('#hdlDownload:enabled').waitFor();
    assert.equal(await reopened.locator('#hdlSource').inputValue(), first);
    assert.doesNotMatch(await reopened.locator('#hdlLocation').textContent(), /原文/);

    const restore = async (verilog) => {
      await page.evaluate(
        ({ path, value }) => {
          window.assets[path] = value;
        },
        { path, value: JSON.stringify({ ...project, verilog }) },
      );
      const tab = await open();
      await tab.locator('#hdlOpen').click();
      return tab;
    };
    const legacy = await restore(undefined);
    assert.equal(await legacy.locator('#hdlContract').inputValue(), '');
    await legacy.locator('#hdlContract').fill(portText);
    await legacy.locator('#hdlPreview').click();
    await legacy.locator('#hdlDownload:enabled').waitFor();
    assert.equal(await legacy.locator('#hdlSource').inputValue(), first);
    const mismatch = await restore({ ...project.verilog, text: '{}' });
    assert.equal(await mismatch.locator('#hdlContract').inputValue(), '');
    await page.getByText('接口与附件不匹配，已跳过接口', { exact: true }).waitFor();

    // A matching checksum is no authority to export or save an invalid contract.
    const forged = await restore({ text: '{}', sha256: digest('{}'), status: 'PASS' });
    assert.equal(await forged.locator('#hdlContract').inputValue(), '{}');
    await forged.locator('#hdlPreview').click();
    await forged.locator('#hdlError:not(:empty)').waitFor();
    assert.ok(await forged.locator('#hdlDownload').isDisabled());
    await forged.locator('#hdlClose').click();
    await forged.locator('#save').click();
    await forged.getByText(/修正或清空接口/).waitFor();
    assert.deepEqual(await page.evaluate(() => window.errors), []);
    assert.equal(await page.evaluate(() => Object.keys(window.assets).length), 2);
  },
);

test(
  'Web verification separates archive matches, click-through differences and stale responses',
  { skip: !executablePath, timeout: 120000 },
  async (t) => {
    const page = await openWorkbench(t);
    await page.setInputFiles('#file', adder);
    await page.waitForFunction(() => document.querySelector('#title').value === 'input.ir');
    await page.click('#hdlOpen');
    await page.fill('#hdlContract', JSON.stringify(contract));
    const original = readFileSync(fixture('hdl/adder/structural.v'), 'utf8');
    const reference = original.replace('U3_A, U1_A, U2_A', 'U3_A, U1_A, U1_A');
    await page.setInputFiles('#hdlReference', {
      name: 'bad.v',
      mimeType: 'text/plain',
      buffer: Buffer.from(reference),
    });
    await page.locator('#hdlReferenceName').filter({ hasText: 'bad.v' }).waitFor();
    await page.click('#hdlPreview');
    await page.waitForSelector('#hdlReceipt');
    const status = await page.textContent('#hdlChecks');
    assert.match(status, /回读\s+PASS/);
    assert.match(status, /参考文件与导出回读\s+FAIL/);
    assert.match(status, /readbackSpec/);
    assert.match(status, /A=0\s+B=1\s+CIN=1/);
    await page.getByRole('button', { name: '导出第 25 行' }).click();
    assert.match(
      await page
        .locator('#hdlSource')
        .evaluate((e) => e.value.slice(e.selectionStart, e.selectionEnd)),
      /assign U3_A/,
    );
    await page.setViewportSize({ width: 375, height: 740 });
    assert.ok(await page.locator('#hdl').evaluate((el) => el.scrollWidth <= el.clientWidth));
    await page.setViewportSize({ width: 1440, height: 960 });
    await page.getByRole('button', { name: '定位引脚 U3.3' }).click();
    await page.waitForSelector('[data-highlight="U3.3"]');
    assert.match(await page.textContent('#canvas output'), /COUT.*U3.3/);
    await page.click('#hdlOpen');
    assert.equal(await page.locator('[data-highlight]').count(), 0);
    await page.click('#hdlClear');
    assert.equal(await page.textContent('#hdlChecks'), '');
    const hold = Promise.withResolvers();
    const api = '**/api/operate';
    await page.route(
      api,
      async (route) => {
        const response = await route.fetch();
        await hold.promise;
        await route.fulfill({ response });
      },
      { times: 1 },
    );
    await Promise.all([page.waitForRequest(api), page.click('#hdlPreview')]);
    await page.selectOption('#hdlStyle', 'structural');
    const delivered = page.waitForResponse(api);
    hold.resolve();
    await delivered;
    await page.route(
      api,
      async (route) => {
        const response = await route.fetch();
        const json = await response.json();
        json.data.source += '// different bytes';
        await route.fulfill({ json });
      },
      { times: 1 },
    );
    await page.click('#hdlPreview');
    await page.waitForSelector('#hdlError:not(:empty)');
    assert.match(await page.textContent('#hdlError'), /不匹配/);
    assert.ok(await page.isHidden('#hdlVerification'));
    assert.ok(await page.isDisabled('#hdlDownload'));
    await page.click('#hdlPreview');
    await page.waitForSelector('#hdlReceipt');
    assert.doesNotMatch(await page.textContent('#hdlChecks'), /FAIL|参考文件/);
    await page.fill('#hdlContract', '{}');
    assert.equal(await page.textContent('#hdlChecks'), '');
    assert.ok(await page.isHidden('#hdlReceipt'));
  },
);

test(
  'a lost revision stream clears the receipt and reconnect reconciles a missed save',
  { skip: !executablePath, timeout: 120000 },
  async (t) => {
    const page = await openWorkbench(t);
    await page.setInputFiles('#file', adder);
    await page.waitForFunction(() => document.querySelector('#title').value === 'input.ir');
    await page.click('#save');
    await page.locator('#state').filter({ hasText: 'r1' }).waitFor();
    // Keep all data requests real. Deliver stream events explicitly so a change
    // can be made while no notifications are being received.
    await page.addInitScript(() => {
      window.EventSource = class {
        static OPEN = 1;
        readyState = 1;
        constructor() {
          window.revisions = this;
        }
        close() {}
      };
    });
    await page.reload();
    await page.waitForFunction(() => window.revisions?.onopen);
    await page.click('#hdlOpen');
    await page.fill('#hdlContract', JSON.stringify(contract));
    await page.click('#hdlPreview');
    await page.locator('#hdlBinding').filter({ hasText: '工程 r1' }).waitFor();
    await page.evaluate(() => {
      window.revisions.readyState = 0;
      window.revisions.onerror();
    });
    assert.ok(await page.isHidden('#hdlReceipt'));
    assert.equal(await page.textContent('#hdlChecks'), '');
    assert.ok(await page.isDisabled('#hdlDownload'));
    await page.click('#hdlPreview');
    await page.locator('#hdlError').filter({ hasText: '修订通知尚未连接' }).waitFor();
    await page.evaluate(async () => {
      const { createClient } = await import('/client/index.js');
      const client = createClient(location.origin);
      const id = new URL(location.href).searchParams.get('id');
      const { project } = await client.get(id);
      await client.save({ id, revision: 1, project, title: 'updated' });
      window.revisions.readyState = 1;
      window.revisions.onopen();
    });
    await page.locator('#state').filter({ hasText: 'r2' }).waitFor();
    assert.equal(await page.inputValue('#title'), 'updated');
    assert.ok(await page.isHidden('#hdl'));
    await page.click('#hdlOpen');
    assert.equal(await page.textContent('#hdlChecks'), '');
    assert.ok(await page.isDisabled('#hdlDownload'));
  },
);
