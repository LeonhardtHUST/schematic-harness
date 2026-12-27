// Run only in a disposable Linux network namespace. Never attach to an existing SiYuan server.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { createService } from '../apps/server/index.js';
import { compareLogic } from '../packages/equivalence/index.js';
import { readVerilog } from '../packages/hdl/read-verilog.js';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const plugin = 'siyuan-schematic-harness';
const origin = 'http://127.0.0.1:38175';
const stock = 'dc0dcc6137604942661d53d03fc82a085825b54fc7d36f0e3f267e0fecb4bf8c';
const kernelHash = 'c7979774090569db8af87d499087808142e355f64c26920c2707a9cb93ecd741';
const archive = process.argv[2];
const dest = process.argv[3];
const executablePath = process.env.SCHEMATIC_EDITOR_BROWSER;
assert.ok(
  archive && dest && executablePath,
  'Provide Chromium, SiYuan 3.9.0 Linux archive and new evidence directory',
);
assert.equal(process.platform, 'linux');
assert.deepEqual(
  Object.keys(networkInterfaces()),
  ['lo'],
  'Run offline with unshare --net and only loopback enabled',
);
mkdirSync(dest);
const root = mkdtempSync(join(tmpdir(), 'siyuan-hdl-'));
const workspace = join(root, 'workspace');
const env = { PATH: '/usr/bin:/bin', HOME: root, TMPDIR: root, LANG: 'C.UTF-8' };
const bundle = 'plugins/siyuan/dist/package.zip';
const sourceFile = 'docs/evidence/hdl/examples/mixed.v';
const dynamic = process.env.SCHEMATIC_TEST_PROOF === '1';
const fixture = readFileSync(sourceFile, 'utf8');
const original = dynamic ? fixture.replace('module mixed(', 'module note_mixed(') : fixture;
const archiveStatus = dynamic ? 'UNMATCHED' : 'MATCHED';
const { server, pairing } = createService();
let kernel, browser, page;
const report = { archive: stock, kernel: kernelHash, source: digest(original), exports: [] };
const checks = [];

function stage() {
  const tar = join(root, 'linux.tar.gz');
  copyFileSync(archive, tar);
  assert.equal(digest(readFileSync(tar)), stock);
  execFileSync('tar', ['xzf', tar, '--strip-components=1', 'siyuan-3.9.0-linux/resources'], {
    cwd: root,
    env,
  });
  const binary = join(root, 'resources/kernel/SiYuan-Kernel');
  assert.equal(digest(readFileSync(binary)), kernelHash);
  const assets = join(workspace, 'data/plugins', plugin);
  mkdirSync(assets, { recursive: true });
  report.pluginZip = digest(readFileSync(bundle));
  for (const name of [
    'index.js',
    'plugin.json',
    'icon.png',
    'preview.png',
    'README.md',
    'LICENSE',
    'OFL.txt',
  ])
    writeFileSync(join(assets, name), execFileSync('unzip', ['-p', bundle, name], { env }));
  report.plugin = digest(readFileSync('plugins/siyuan/plugin.cjs'));
  assert.equal(digest(readFileSync(join(assets, 'index.js'))), report.plugin);
  kernel = spawn(
    binary,
    [
      'serve',
      '--wd',
      join(root, 'resources'),
      '--workspace',
      workspace,
      '--home-dir',
      root,
      '--port',
      '38175',
      '--fixed-port=false',
      '--mode',
      'prod',
      '--lang',
      'en',
    ],
    { cwd: root, env, stdio: 'ignore' },
  );
}
async function wait(check) {
  for (let i = 0; i < 120; i++) {
    assert.equal(kernel.exitCode, null, 'SiYuan stopped unexpectedly');
    const result = await check();
    if (result) return result;
    await delay(200);
  }
  throw Error('SiYuan readback timeout');
}
async function api(path, data = {}) {
  const result = await page.request.post(origin + '/api/' + path, {
    data,
    maxRedirects: 0,
    timeout: 10000,
  });
  assert.equal(result.status(), 200, path);
  const value = await result.json();
  if (path === 'filetree/createDocWithMd' && value.data?.reason === 'indexUnavailable') return null;
  assert.equal(value.code, 0, path + ' ' + value.msg);
  return value.data;
}
async function createNote() {
  await wait(async () => (await api('system/bootProgress').catch(() => null))?.progress === 100);
  report.version = await api('system/version');
  assert.equal(report.version, '3.9.0');
  assert.equal((await api('system/getWorkspaceInfo')).workspaceDir, workspace);
  const entry = await page.request.post(origin + '/api/file/getFile', {
    data: { path: '/data/plugins/' + plugin + '/index.js' },
    maxRedirects: 0,
  });
  assert.equal(digest(await entry.body()), report.plugin);
  await api('setting/setBazaar', { trust: true });
  assert.equal(
    (await api('petal/setPetalEnabled', { packageName: plugin, enabled: true })).enabled,
    true,
  );
  const notebook = (await api('notebook/createNotebook', { name: 'HarnessFixture' })).notebook.id;
  await wait(async () =>
    (await api('notebook/lsNotebooks')).notebooks.some((n) => n.id === notebook && !n.closed),
  );
  const doc = await wait(() =>
    api('filetree/createDocWithMd', {
      notebook,
      path: '/HDL',
      markdown: 'Before\n\nTarget\n\nAfter',
    }),
  );
  report.document = typeof doc === 'string' ? doc : doc.id;
  assert.match(report.document, /^\d{14}-[a-z0-9]{7}$/);
}
async function loadNote() {
  await page.goto(origin + '/?id=' + report.document, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    (name) => window.siyuan?.ws?.app?.plugins?.some((p) => p.name === name),
    plugin,
  );
  const target = page
    .locator('.protyle-wysiwyg [data-type="NodeParagraph"]:visible')
    .filter({ hasText: 'Target' })
    .last();
  await target.waitFor();
  const skip = page
    .locator('.onboarding')
    .getByText('Skip and start writing', { exact: true })
    .last();
  if (await skip.isVisible()) await skip.click();
  return target;
}
async function pair() {
  const frame = page.frameLocator('iframe[src*="embed=siyuan"]:visible').last();
  await frame.locator('#code:visible').waitFor();
  await frame
    .locator('#code')
    .fill(pairing)
    .catch(() => {
      throw Error('Cannot fill SiYuan pairing field');
    });
  await frame.locator('#pair').click();
  await frame.locator('#canvas svg').waitFor();
  return frame;
}
async function download(frame, id) {
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    frame.locator('#' + id).click(),
  ]);
  return readFileSync(await file.path(), 'utf8');
}
async function provePreview(frame, name, reference) {
  const [response] = await Promise.all([
    page.waitForResponse(
      (res) =>
        res.url() === 'http://127.0.0.1:47831/api/proof' &&
        res.request().method() === 'POST' &&
        res.request().postDataJSON().style === 'structural' &&
        res.request().postDataJSON().reference === reference,
      { timeout: 180000 },
    ),
    frame.locator('#hdlPreview').click(),
  ]);
  assert.equal(response.status(), 200);
  const { generated } = (await response.json()).data.verification;
  const agrees = reference === original;
  assert.equal(generated.status, 'PROVED', generated.reason);
  assert.equal(generated.scope, agrees ? 'diagram-export-reference' : 'diagram-export');
  await frame.locator('#hdlProofDownload:visible').waitFor();
  const record = JSON.parse(await download(frame, 'hdlProofDownload'));
  assert.deepEqual(record, generated.certificate);
  assert.equal(record.format, 'hdl-proof/1');
  assert.equal(record.source, await frame.locator('#hdlSource').inputValue());
  assert.equal(record.reference, agrees ? original : null);
  assert.deepEqual(record.axioms, []);
  assert.ok(record.goals.includes('UserCircuit.correct'));
  assert.match(
    await frame.locator('#hdlProofStatus').textContent(),
    agrees ? /图稿、导出和参考等价/ : /未证明参考/,
  );
  assert.match(await frame.locator('#hdlChecks').textContent(), /未匹配/);
  if (!agrees) assert.match(await frame.locator('#hdlChecks').textContent(), /FAIL/);
  writeFileSync(join(dest, name + '.proof.json'), JSON.stringify(record, null, 2) + '\n');
  await frame.locator('#hdl').screenshot({ path: join(dest, name + '.png') });
  report.proofs ??= [];
  report.proofs.push({
    name,
    status: generated.status,
    scope: generated.scope,
    source: digest(record.source),
    reference: digest(reference),
  });
}
async function exportBoth(frame, phase) {
  const result = {};
  for (const style of ['assign', 'structural']) {
    await frame.locator('#hdlStyle').selectOption(style);
    if (dynamic && phase === 'before' && style === 'structural')
      await provePreview(frame, 'note', original);
    else await frame.locator('#hdlPreview').click();
    await frame.locator('#hdlDownload:enabled').waitFor();
    const text = await download(frame, 'hdlDownload');
    assert.equal(text, await frame.locator('#hdlSource').inputValue());
    const check = JSON.parse(await download(frame, 'hdlReceipt'));
    assert.equal(check.binding.sourceSha256, digest(text));
    assert.equal(check.proof.status, archiveStatus);
    assert.equal(check.readback.status, 'PASS');
    assert.ok(check.binding.view.draft);
    if (phase === 'before') {
      assert.equal(check.comparison.status, 'PASS');
      assert.equal(check.binding.referenceSha256, digest(original));
    } else {
      assert.equal(check.comparison, undefined);
      assert.ok(report.assets[0].source.includes(check.binding.view.asset));
    }
    checks.push(check);
    const comparison = compareLogic(readVerilog(original).logic, readVerilog(text).logic);
    assert.deepEqual(comparison, { status: 'PASS', checked: 8 });
    report.exports.push({ phase, style, sha256: digest(text), ...comparison });
    writeFileSync(join(dest, phase + '-' + style + '.v'), text);
    result[style] = text;
  }
  await frame.locator('#hdlClose').click();
  return result;
}
async function inspect(row) {
  const source = row['custom-data-assets'];
  const image = row['custom-schematic-image'];
  assert.match(source, /^assets\/schematic-harness\/[a-f0-9-]{36}\.schematic\.json$/);
  assert.equal(image, source.replace('.schematic.json', '.svg'));
  const project = await page.request.get(origin + '/' + source, { maxRedirects: 0 });
  assert.equal(project.status(), 200);
  const data = await project.json();
  assert.equal(data.ir.components.length, 6);
  assert.equal(data.layout.parts.length, 6);
  assert.equal(digest(data.verilog.text + '\n'), report.interface);
  assert.equal(digest(JSON.stringify([data.ir, data.verilog.text])), data.verilog.sha256);
  const svg = await page.request.get(origin + '/' + image, { maxRedirects: 0 });
  assert.equal(svg.status(), 200);
  assert.match(await svg.text(), /G6/);
  assert.match(await svg.text(), /fill="#fff"/);
  report.assets.push({
    source,
    image,
    projectSha256: digest(await project.body()),
    svgSha256: digest(await svg.body()),
    previous: data.previous,
    rotation: data.layout.parts[0].rotation,
    binding: data.verilog.sha256,
  });
  return data;
}
async function exercise() {
  await createNote();
  console.log('SiYuan isolated workspace ready');
  const target = await loadNote();
  report.anchor = await target.getAttribute('data-node-id');
  await target.locator('[contenteditable=true]').first().click();
  await page.keyboard.press('End');
  await page.keyboard.type(' /schematic', { delay: 85 });
  await page.getByText('插入原理图', { exact: true }).last().click();
  const frame = await pair();
  await frame.locator('#hdlRead').click();
  await frame
    .locator('#hdlVFile')
    .setInputFiles(
      dynamic
        ? { name: 'note-mixed.v', mimeType: 'text/plain', buffer: Buffer.from(original) }
        : sourceFile,
    );
  await frame.locator('#hdlApply:enabled').waitFor();
  assert.equal(await frame.locator('#hdlText').inputValue(), original);
  await frame.locator('#hdlMode').selectOption('gates');
  await frame.locator('#hdlApply').click();
  await frame.locator('#hdlInput').waitFor({ state: 'hidden' });
  await frame.locator('#hdlOpen').click();
  const contract = await download(frame, 'hdlSaveContract');
  report.interface = digest(contract);
  const before = await exportBoth(frame, 'before');
  await frame.locator('#save').click();
  await frame.getByText('已保存至笔记', { exact: true }).waitFor();
  const rows = () =>
    api('query/sql', {
      stmt:
        "SELECT id FROM blocks WHERE root_id='" +
        report.document +
        "' AND type='p' AND ial LIKE '%custom-schematic-image%'",
    });
  report.block = await wait(async () => (await rows())[0]?.id);
  const attrs = () => api('attr/getBlockAttrs', { id: report.block });
  const first = await attrs();
  report.assets = [];
  const a = await inspect(first);
  assert.equal(a.previous, null);
  console.log('SiYuan saved schematic and SVG');
  await loadNote();
  const image = page
    .locator('[data-node-id="' + report.block + '"] img[src*="schematic-harness"]:visible')
    .last();
  await image.waitFor();
  await wait(() => image.evaluate((el) => el.complete && el.naturalWidth > 0));
  assert.equal(
    await image.evaluate(
      (el) => el.closest('[data-node-id]').previousElementSibling?.dataset.nodeId,
    ),
    report.anchor,
  );
  await page.mouse.move(5, 5);
  await page.screenshot({ path: join(dest, 'insert.png') });
  await image.click({ button: 'right' });
  await page.getByText('Plugin', { exact: true }).last().hover();
  await page.getByText('编辑原理图', { exact: true }).last().click();
  const reopened = await pair();
  assert.equal(await reopened.locator('#canvas [data-part]').count(), 6);
  await reopened.locator('[data-label="ref"][data-index="0"]').click();
  await reopened.getByRole('button', { name: '旋转 R', exact: true }).click();
  await reopened.locator('#hdlOpen').click();
  assert.equal((await reopened.locator('#hdlContract').inputValue()) + '\n', contract);
  assert.equal(await reopened.locator('#hdlSource').inputValue(), '');
  assert.ok(await reopened.locator('#hdlDownload').isDisabled());
  assert.ok(await reopened.locator('#hdlSaveContract').isDisabled());
  await page.screenshot({ path: join(dest, 'reopen.png') });
  assert.deepEqual(await exportBoth(reopened, 'after'), before);
  await api('attr/setBlockAttrs', { id: report.block, attrs: { 'custom-test': 'keep' } });
  await reopened.locator('#save').click();
  await reopened.getByText('已保存至笔记', { exact: true }).waitFor();
  const second = await wait(async () => {
    const row = await attrs();
    return row['custom-data-assets'] !== first['custom-data-assets'] && row;
  });
  assert.equal(second['custom-test'], 'keep');
  const b = await inspect(second);
  assert.equal(b.previous, first['custom-data-assets']);
  assert.deepEqual(b.ir, a.ir);
  assert.equal(b.layout.parts[0].rotation, (a.layout.parts[0].rotation + 90) % 360);
  assert.notEqual(report.assets[0].svgSha256, report.assets[1].svgSha256);
  // Neither a fresh proof of the export alone nor an archived proof of a
  // different spec should obscure a conflicting external reference.
  await reopened.locator('#hdlOpen').click();
  const wrong = original.replace('and (Y,r,s)', 'and (Y,r,C)');
  await reopened.locator('#hdlReference').setInputFiles({
    name: 'different.v',
    mimeType: 'text/plain',
    buffer: Buffer.from(wrong),
  });
  await reopened.locator('#hdlReferenceName').filter({ hasText: 'different.v' }).waitFor();
  if (dynamic) await provePreview(reopened, 'note-only', wrong);
  else await reopened.locator('#hdlPreview').click();
  await reopened.locator('#hdlReceipt').waitFor();
  const disagreement = JSON.parse(await download(reopened, 'hdlReceipt'));
  assert.equal(disagreement.proof.status, archiveStatus);
  assert.equal(disagreement.binding.referenceSha256, digest(wrong));
  assert.equal(disagreement.comparison.status, 'FAIL');
  assert.deepEqual(disagreement.comparison.counterexample.differentOutputs, ['Y']);
  assert.equal(disagreement.binding.view.draft, undefined);
  assert.ok(report.assets[1].source.includes(disagreement.binding.view.asset));
  await reopened.locator('#hdl').screenshot({ path: join(dest, 'disagreement.png') });
  await reopened.getByRole('button', { name: '定位引脚 G5.Y' }).click();
  await reopened.locator('[data-highlight="G5.Y"]').waitFor();
  await reopened.locator('#canvas').screenshot({ path: join(dest, 'pin.png') });
  writeFileSync(
    join(dest, 'verification.json'),
    JSON.stringify(
      {
        version: report.version,
        browser: report.browser,
        plugin: report.plugin,
        checks,
        disagreement,
      },
      null,
      2,
    ) + '\n',
  );
  // Simulate a concurrent revert to the previous source in this synthetic note.
  await api('attr/setBlockAttrs', {
    id: report.block,
    attrs: {
      'custom-data-assets': first['custom-data-assets'],
    },
  });
  const dialog = page.waitForEvent('dialog');
  const save = reopened.locator('#save').click();
  const conflict = await dialog;
  assert.match(conflict.message(), /另存为副本/);
  await conflict.dismiss();
  await save;
  await reopened.getByText('保存已取消', { exact: true }).waitFor();
  assert.equal(await reopened.locator('[data-highlight]').count(), 0);
  assert.equal((await attrs())['custom-data-assets'], first['custom-data-assets']);
  assert.deepEqual(await rows(), [{ id: report.block }]);
  report.staleSave = 'cancelled';
  writeFileSync(join(dest, 'result.json'), JSON.stringify(report, null, 2) + '\n');
  console.log('PASS', report);
}
try {
  server.listen(47831, '127.0.0.1');
  await once(server, 'listening');
  stage();
  browser = await chromium.launch({
    executablePath,
    env,
    args: ['--disable-background-networking', '--disable-gpu'],
  });
  report.browser = browser.version();
  page = await browser.newPage({ viewport: { width: 1560, height: 1024 }, locale: 'en-US' });
  page.setDefaultTimeout(20000);
  page.on('pageerror', (e) => console.warn(e.message.slice(0, 128)));
  await exercise();
} catch (error) {
  if (page) await page.screenshot({ path: join(dest, 'error.png') }).catch(() => {});
  throw error;
} finally {
  if (browser) await browser.close();
  if (kernel && kernel.exitCode === null && kernel.signalCode === null) {
    const stopped = once(kernel, 'exit');
    kernel.kill('SIGTERM');
    const timer = setTimeout(() => kernel.kill('SIGKILL'), 3000);
    await stopped;
    clearTimeout(timer);
  }
  if (server.listening) {
    server.closeAllConnections();
    server.close();
  }
  rmSync(root, { force: true, recursive: true });
}
