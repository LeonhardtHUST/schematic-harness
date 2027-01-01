// The Linux kernel runs in its own network namespace in every mode.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, _electron } from 'playwright-core';
import { requireOfflineDisplay } from './desktop-isolation.mjs';
import { checkLocator, desktopDesign, showPackage, zoomReference } from './desktop-design.mjs';
import { metrics } from './measure-routing.mjs';
import { createService } from '../apps/server/index.js';
import { scene } from '../packages/editor/draw.js';
import { index } from '../packages/editor/model.js';
import { renderSchematic } from '../packages/render/index.js';
import { compareLogic } from '../packages/equivalence/index.js';
import { readVerilog } from '../packages/hdl/read-verilog.js';

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const plugin = 'siyuan-schematic-harness';
const origin = 'http://127.0.0.1:38175';
const native = process.argv[4] === '--native';
assert.ok(
  native
    ? process.argv.length <= 6
    : process.argv.length <= 5 && (!process.argv[4] || process.argv[4] === '--desktop'),
  'Use --native [fixture] on the private Windows desktop or --desktop on isolated Xvfb',
);
const design = desktopDesign(process.argv[5]);
const { width, kind, top, parts, registers } = design;
const nested = kind === 'composition';
const version = native ? '3.9.1' : '3.9.0';
const stock = native
  ? 'e439b4f3071fe77bc9c48c66090cf25432d3208c856099bde7b7b05f84e24119'
  : 'dc0dcc6137604942661d53d03fc82a085825b54fc7d36f0e3f267e0fecb4bf8c';
const kernelHash = native
  ? '4cffba6b27f8fdbe47100c029b405476555f772d91ca7d2302a7a0df2f924522'
  : 'c7979774090569db8af87d499087808142e355f64c26920c2707a9cb93ecd741';
const archive = process.argv[2];
const dest = process.argv[3];
const desktop = native || process.argv[4] === '--desktop';
const executablePath = process.env.SCHEMATIC_EDITOR_BROWSER;
assert.ok(
  archive && dest && (desktop || executablePath),
  'Provide Chromium, SiYuan ' + version + ' Linux archive and new evidence directory',
);
if (native) assert.equal(process.platform, 'linux');
else if (desktop) requireOfflineDisplay();
else {
  assert.equal(process.platform, 'linux');
  assert.deepEqual(
    Object.keys(networkInterfaces()),
    ['lo'],
    'Run offline with unshare --net and only loopback enabled',
  );
}
mkdirSync(dest);
const root = mkdtempSync(join(tmpdir(), 'siyuan-hdl-'));
const workspace = join(root, 'workspace');
const env = { PATH: '/usr/bin:/bin', HOME: root, TMPDIR: root, LANG: 'C.UTF-8' };
const bundle = 'plugins/siyuan/dist/package.zip';
const sourceFile = 'docs/evidence/hdl/examples/mixed.v';
const dynamic = process.env.SCHEMATIC_TEST_PROOF === '1';
const fixture = desktop ? design.source : readFileSync(sourceFile, 'utf8');
const original = dynamic ? fixture.replace('module mixed(', 'module note_mixed(') : fixture;
const archiveStatus = dynamic ? 'UNMATCHED' : 'MATCHED';
const { server, pairing } = createService();
let kernel, browser, page, app, windows;
const report = { archive: stock, kernel: kernelHash, source: digest(original), exports: [] };
const checks = [];

function stage() {
  const tar = join(root, 'linux.tar.gz');
  copyFileSync(archive, tar);
  assert.equal(digest(readFileSync(tar)), stock);
  execFileSync(
    'tar',
    [
      'xzf',
      tar,
      '--strip-components=1',
      desktop && !native ? 'siyuan-3.9.0-linux' : 'siyuan-' + version + '-linux/resources',
    ],
    {
      cwd: root,
      env,
    },
  );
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
  if (desktop) return;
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
    assert.equal((app?.process() ?? kernel).exitCode, null, 'SiYuan stopped unexpectedly');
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
  assert.equal(report.version, version);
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
  const base = desktop
    ? 'https://127.0.0.1:' + (native ? 6806 : 38175) + '/stage/build/app/'
    : origin + '/';
  await page.goto(base + '?id=' + report.document, { waitUntil: 'domcontentloaded' });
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
  if (desktop) return desktopExercise(frame);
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
  if (native) {
    process.env.TMPDIR = root;
    const { startWindows } = await import('./siyuan-win32.mjs');
    windows = await startWindows(root, workspace, env, report);
    kernel = windows.kernel;
    await startDesktop();
  } else if (desktop) {
    mkdirSync(join(root, '.config/siyuan'), { recursive: true });
    writeFileSync(join(root, '.config/siyuan/workspace.json'), JSON.stringify([workspace]));
    await startDesktop();
  } else {
    browser = await chromium.launch({
      executablePath,
      env,
      args: ['--disable-background-networking', '--disable-gpu'],
    });
    report.browser = browser.version();
    page = await browser.newPage({ viewport: { width: 1560, height: 1024 }, locale: 'en-US' });
    page.setDefaultTimeout(20000);
  }
  if (!desktop) page.on('pageerror', (e) => console.warn(e.message.slice(0, 128)));
  await exercise();
} catch (error) {
  if (page) await page.screenshot({ path: join(dest, 'error.png') }).catch(() => {});
  throw error;
} finally {
  try {
    if (windows) await windows.close();
    if (app) await stopDesktop();
    if (browser) await browser.close();
    if (!windows && kernel && kernel.exitCode === null && kernel.signalCode === null) {
      const stopped = once(kernel, 'exit');
      kernel.kill('SIGTERM');
      const timer = setTimeout(() => kernel.kill('SIGKILL'), 3000);
      await stopped;
      clearTimeout(timer);
    }
  } finally {
    if (server.listening) {
      server.closeAllConnections();
      server.close();
    }
    rmSync(root, { force: true, recursive: true });
  }
}
if (desktop) {
  if (windows) {
    assert.ok(!existsSync(root));
    assert.ok(kernel.signalCode || kernel.exitCode !== null);
    // windows.close() requires the controller to acknowledge cleanup after
    // verifying each Win32 Job has exited and removing the Windows copy.
    report.cleanup = { jobsExited: true, kernelExited: true, temporaryCopiesRemoved: true };
  }
  const filename = report.leanEnabled === false ? 'preview.json' : 'result.json';
  writeFileSync(join(dest, filename), JSON.stringify(report, null, 2) + '\n');
}

async function startDesktop() {
  if (windows) {
    page = await windows.open();
    await page.waitForFunction((v) => window.siyuan?.config?.system?.kernelVersion === v, version);
    const renderer = await page.evaluate(() => ({
      platform: window.process?.platform,
      electron: window.process?.versions?.electron,
    }));
    assert.deepEqual(renderer, { platform: 'win32', electron: report.desktop.electron });
    report.desktop.renderer = renderer.platform;
    page.setDefaultTimeout(20000);
    return;
  }
  app = await _electron.launch({
    executablePath: join(root, 'siyuan'),
    cwd: root,
    env: { ...env, DISPLAY: process.env.DISPLAY, XAUTHORITY: process.env.XAUTHORITY },
    args: [
      '--no-sandbox',
      '--disable-gpu',
      '--workspace',
      workspace,
      '--port',
      '38175',
      '--lang',
      'en',
    ],
  });
  report.desktop = await app.evaluate(({ app }) => ({
    version: app.getVersion(),
    packaged: app.isPackaged,
    electron: process.versions.electron,
  }));
  assert.ok(report.desktop.packaged);
  page = await wait(() =>
    app.windows().find((w) => w.url().startsWith('https://127.0.0.1:38175/stage/build/app/')),
  );
  await page.waitForFunction(() => window.siyuan?.config?.system?.kernelVersion === '3.9.0');
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((w) => w.webContents.getURL().includes('/stage/build/app/'))
      .setSize(1600, 1000),
  );
  page.setDefaultTimeout(20000);
  page.on('pageerror', (e) => console.warn(e.message.slice(0, 128)));
}
async function stopDesktop() {
  if (windows) {
    await windows.stop();
    page = undefined;
    return;
  }
  const child = app.process();
  await api('system/exit', { force: true }).catch(() => {});
  await Promise.race([app.close().catch(() => {}), delay(4000)]);
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  if (child.exitCode === null && child.signalCode === null) await once(child, 'exit');
  app = page = undefined;
}

async function desktopExercise(frame) {
  const input = async (f) => {
    await f.locator('#designOpen').click();
    await f.locator('#designKind').selectOption(kind);
    await f.locator('#designTop').fill(top);
    await f.locator('#designParams').fill('W=' + width);
    await f.locator('#designText').fill(fixture);
  };
  await input(frame);
  // Wait for both mapping and the draft proof request. Closing the panel
  // must abort the actual request before we replace the temporary asset.
  const { promise: cancelled, resolve: disconnected } = Promise.withResolvers();
  const proofStarted = page.waitForRequest(
    (req) =>
      req.url().endsWith('/api/design') && req.method() === 'POST' && !!req.postDataJSON().ir,
  );
  const observe = (req, res) => {
    if (req.url === '/api/design')
      res.once('close', () => {
        if (!res.writableFinished) disconnected(true);
      });
  };
  server.on('request', observe);
  await frame.locator('#designApply').click();
  await proofStarted;
  await frame.locator('#designIR:visible').waitFor();
  assert.equal(await frame.locator('#canvas [data-part]').count(), parts);
  if (windows) {
    await windows.download(frame.locator('#designIR'), 'ir');
    report.parameter = 'W=' + width;
    report.downloadedIR = digest(readFileSync(join(root, 'panel.ir.json')));
  }
  const closeDraft = () => frame.locator('#designClose').click();
  if (windows && process.env.SCHEMATIC_LEAN !== '') {
    const { observeCancellation } = await import('./desktop-proof-audit.mjs');
    report.draftAudit = await observeCancellation(root, closeDraft);
  } else await closeDraft();
  if (process.env.SCHEMATIC_LEAN !== '') {
    assert.ok(
      await Promise.race([cancelled, delay(8000, false, { ref: false })]),
      'draft proof did not disconnect',
    );
    report.draftCancelled = true;
  }
  server.off('request', observe);
  await frame.locator('#save').click();
  await frame.getByText('已保存至笔记', { exact: true }).waitFor();
  report.block = await wait(
    async () =>
      (
        await api('query/sql', {
          stmt:
            "SELECT id FROM blocks WHERE root_id='" +
            report.document +
            "' AND type='p' AND ial LIKE '%custom-schematic-image%'",
        })
      )[0]?.id,
  );
  const asset = async () => {
    const row = await api('attr/getBlockAttrs', { id: report.block });
    const file = row['custom-data-assets'];
    assert.match(file, /^assets\/schematic-harness\/[a-f0-9-]{36}\.schematic\.json$/);
    const project = await page.request.get(origin + '/' + file, { maxRedirects: 0 });
    const drawing = await page.request.get(origin + '/' + file.replace('.schematic.json', '.svg'), {
      maxRedirects: 0,
    });
    const data = await project.json();
    let storedSvg, routing, render;
    if (windows) {
      const svg = file.replace('.schematic.json', '.svg');
      const bytes = readFileSync(join(workspace, 'data', svg));
      assert.deepEqual(await project.body(), readFileSync(join(workspace, 'data', file)));
      const raw = await page.request.post(origin + '/api/file/getFile', {
        data: { path: '/data/' + svg },
        maxRedirects: 0,
      });
      assert.deepEqual(await raw.body(), bytes);
      storedSvg = digest(bytes);
      // SiYuan expands empty elements in the served SVG. Compare both XML
      // trees and read the wire groups separately from the package artwork.
      const reference = renderSchematic(data.ir, { backend: 'svg', layout: data.layout }).svg;
      const inspect = ([source, served, reference]) => {
        const parse = (s) => new DOMParser().parseFromString(s, 'image/svg+xml').documentElement;
        const svg = parse(source);
        if (svg.localName !== 'svg' || !svg.isEqualNode(parse(served)))
          throw Error('Rendered and stored SVG differ');
        // The plugin adds a white background and thumbnail dimensions, and
        // strips editor metadata. All artwork, labels and fonts must survive.
        const expected = parse(reference);
        for (const node of expected.querySelectorAll(
          '[data-component],[data-pin],[data-net],[pointer-events]',
        ))
          for (const key of ['data-component', 'data-pin', 'data-net', 'pointer-events'])
            node.removeAttribute(key);
        const paper = svg.firstElementChild;
        const box = expected.getAttribute('viewBox').split(/\s+/).map(Number);
        const scale = Math.min(1, 1200 / box[2], 1000 / box[3]);
        if (
          paper?.localName !== 'rect' ||
          paper.getAttribute('fill') !== '#fff' ||
          ['x', 'y', 'width', 'height'].some(
            (key, i) => paper.getAttribute(key) !== String(box[i]),
          ) ||
          ['width', 'height'].some(
            (key, i) =>
              Number(svg.getAttribute(key)) !== Math.max(1, Math.round(box[i + 2] * scale)),
          )
        )
          throw Error('Incorrect note background or thumbnail dimensions');
        paper.remove();
        svg.removeAttribute('width');
        svg.removeAttribute('height');
        if (!expected.isEqualNode(svg)) throw Error('Note artwork differs from the saved project');
        const paths = [...svg.children]
          .filter((g) => g.localName === 'g' && g.getAttribute('fill') === 'none')
          .flatMap((g) => [...g.querySelectorAll('path')].map((p) => p.getAttribute('d')));
        return { paths, texts: svg.querySelectorAll('text').length };
      };
      const { paths, texts } = await page.evaluate(inspect, [
        bytes.toString(),
        await drawing.text(),
        reference,
      ]);
      render = { svg: digest(reference), texts };
      if (data.previous) {
        // Change only the in-memory copies. Both versions still agree, so
        // detecting the wrong designator depends on re-rendering the project.
        const changed = bytes.toString().replace('>U1<', '>U0<');
        assert.notEqual(changed, bytes.toString());
        await assert.rejects(
          page.evaluate(inspect, [changed, changed, reference]),
          /Note artwork differs/,
        );
        render.wrongDesignatorRejected = true;
      }
      const { routes } = scene(data);
      assert.equal(paths.length, routes.length);
      const pins = index(data);
      const traces = data.layout.wires.map(({ a, b }, i) => {
        const route = routes[i];
        assert.equal(paths[i], 'M' + route.map(({ x, y }) => x + ' ' + y).join('L'));
        const net = pins.get(a).net;
        assert.equal(net, pins.get(b).net);
        return { route, net };
      });
      const { wires, length, uniqueLength, overlaps, contacts } = metrics(traces);
      assert.ok(wires > 0);
      assert.equal(overlaps, 0);
      assert.equal(contacts, 0);
      assert.equal(length, uniqueLength);
      routing = { wires, overlaps, contacts, routes: digest(JSON.stringify(routes)) };
    }
    assert.equal(data.ir.components.length, parts);
    assert.equal(
      data.ir.components.filter((c) => c.value === 'SN74HC74N').length,
      Math.ceil(registers / 2),
    );
    assert.match(await drawing.text(), /SN74HC74N/);
    return {
      file,
      project: digest(await project.body()),
      svg: digest(await drawing.body()),
      ...(windows && { storedSvg, routing, render }),
      ir: digest(JSON.stringify(data.ir)),
      previous: data.previous,
      rotation: data.layout.parts[0].rotation,
    };
  };
  const first = await asset();
  console.log('Saved', top, 'project');
  const previous = windows?.pid ?? app.process().pid;
  await stopDesktop();
  await startDesktop();
  assert.notEqual(windows?.pid ?? app.process().pid, previous);
  await wait(async () => (await api('system/bootProgress').catch(() => null))?.progress === 100);
  assert.equal((await api('system/getWorkspaceInfo')).workspaceDir, workspace);
  await loadNote();
  assert.deepEqual(await asset(), first);
  report.restarted = true;
  console.log('Desktop restarted, assets unchanged');
  const image = page
    .locator('[data-node-id="' + report.block + '"] img[src*="schematic-harness"]:visible')
    .last();
  await image.waitFor();
  await page.screenshot({ path: join(dest, 'insert.png') });
  await image.click({ button: 'right' });
  await page.getByText('Plugin', { exact: true }).last().hover();
  await page.getByText('编辑原理图', { exact: true }).last().click();
  const reopened = await pair();
  const ref = reopened.locator('[data-label="ref"][data-index="0"]');
  if (width > 2)
    report.labelHeightPx = await zoomReference(page, reopened.locator('#canvas svg'), ref);
  await ref.click();
  await reopened.getByRole('button', { name: '旋转 R', exact: true }).click();
  await reopened.locator('#save').click();
  await reopened.getByText('已保存至笔记', { exact: true }).waitFor();
  const second = await asset();
  assert.equal(second.previous, first.file);
  assert.equal(second.ir, first.ir);
  assert.equal(second.rotation, (first.rotation + 90) % 360);
  assert.notEqual(second.svg, first.svg);
  report.assets = [first, second];
  if (width > 2) report.rotatedView = await showPackage(reopened, reopened.locator('#canvas svg'));
  await page.screenshot({ path: join(dest, 'reopened.png') });
  if (windows && width > 2) {
    report.locator = await checkLocator(reopened, reopened.locator('#canvas svg'), parts, () =>
      page.screenshot({ path: join(dest, 'located.png') }),
    );
    assert.deepEqual(await asset(), second);
  }
  console.log('Reopened and saved new version');
  await input(reopened);
  // Four separate audits can each take up to ten minutes under load.
  const proofTimeout = 4 * 600000 + 30000;
  const started = performance.now();
  const [proofResponse] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().endsWith('/api/design') &&
        r.request().method() === 'POST' &&
        r.request().postDataJSON().asset,
      { timeout: proofTimeout },
    ),
    reopened.locator('#designVerify').click(),
  ]);
  await reopened.locator('#designApply:enabled').waitFor({ timeout: proofTimeout });
  const status = await reopened.locator('#designStatus').textContent();
  if (process.env.SCHEMATIC_LEAN === '') {
    assert.match(status, /未启用/);
    report.leanEnabled = false;
    console.log('Preview OK');
    return;
  }
  assert.match(status, /PROVED/);
  if (windows) report.proofElapsedMs = Math.round(performance.now() - started);
  await page.screenshot({ path: join(dest, 'verified.png') });
  const destFile = join(root, 'panel.design.json');
  if (windows) await windows.download(reopened.locator('#designDownload'), 'design');
  else {
    await app.evaluate(({ session }, file) => {
      session.defaultSession.once('will-download', (_event, item) => {
        item.setSavePath(file);
        item.once('done', (_event, state) => (globalThis.hdlDownloadState = state));
      });
    }, destFile);
    await reopened.locator('#designDownload').click();
    assert.equal(await wait(() => app.evaluate(() => globalThis.hdlDownloadState)), 'completed');
  }
  const cert = JSON.parse(readFileSync(destFile, 'utf8'));
  assert.equal(cert.format, 'hdl-design/3');
  for (const audit of cert.proofs) assert.deepEqual(audit.axioms, []);
  const response = await proofResponse.json();
  assert.deepEqual(response.data.certificate, cert);
  assert.equal(cert.proofs[0].record.registers, registers);
  assert.equal(response.data.instances?.length, design.paths);
  if (nested)
    assert.deepEqual(
      response.data.instances.map((i) => i.path),
      cert.proofs[0].record.paths,
    );
  assert.deepEqual(
    cert.proofs.map((p) => p.suite),
    [nested ? 'nested' : 'sv-frontend', 'sequential-diagram', 'temporal-json', 'artifact-json'],
  );
  assert.equal(cert.binding.hashes['diagram.json'], first.ir);
  assert.equal(
    'assets/schematic-harness/' + cert.binding.document.asset + '.schematic.json',
    second.file,
  );
  assert.equal(cert.binding.hashes['source.sv'], report.source);
  if (windows) assert.equal(cert.binding.hashes['sequential.json'], report.downloadedIR);
  writeFileSync(join(dest, top + '.design.json'), JSON.stringify(cert, null, 2) + '\n');
  await reopened.locator('#designParams').fill('W=1');
  assert.ok(await reopened.locator('#designDownload').isHidden());
  report.invalidated = true;
  // Deliver the earlier proof only after switching the actual note back to its prior asset.
  await reopened.locator('#designParams').fill('W=' + width);
  const { promise: pending, resolve: arrived } = Promise.withResolvers();
  const { promise: ready, resolve: release } = Promise.withResolvers();
  const { promise: complete, resolve: done } = Promise.withResolvers();
  await page.route(
    '**/api/design',
    async (route) => {
      arrived(route.request().postDataJSON().asset);
      await ready;
      try {
        await route.fulfill({ json: response });
      } catch (error) {
        if (!route.request().failure()) throw error;
      } finally {
        done();
      }
    },
    { times: 1 },
  );
  await reopened.locator('#designVerify').click();
  assert.equal(
    await Promise.race([pending, delay(5000, null, { ref: false })]),
    cert.binding.document.asset,
  );
  // Electron handles window.confirm outside Playwright's page dialog events.
  // Acknowledge this one expected prompt in the disposable note.
  await page.evaluate(() => {
    const confirm = window.confirm;
    window.confirm = (message) => {
      window.confirm = confirm;
      window.historyQuestion = message;
      return message === '切换版本将放弃未保存的修改，继续？';
    };
  });
  await page.getByText('打开上一版本', { exact: true }).last().click();
  await page.getByText('正在查看历史，保存将生成新版本', { exact: true }).last().waitFor();
  assert.equal(
    await page.evaluate(() => window.historyQuestion),
    '切换版本将放弃未保存的修改，继续？',
  );
  await reopened.locator('#designApply:enabled').waitFor({ state: 'attached' });
  release();
  await complete;
  await delay(300);
  assert.ok(await reopened.locator('#designDownload').evaluate((el) => el.hidden));
  assert.doesNotMatch(await reopened.locator('#designStatus').textContent(), /PROVED/);
  assert.equal((await asset()).file, second.file);
  report.history = { viewed: first.file, current: second.file, lateCertificateHidden: true };
  report.audits = cert.proofs.map((p) => [p.suite, p.goals.length]);
  console.log('Verified', report.audits);
}
