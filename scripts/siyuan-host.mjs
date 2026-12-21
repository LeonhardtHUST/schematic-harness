import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { createService } from '../apps/server/index.js';
const digest = (value) => createHash('sha256').update(value).digest('hex');
const native = process.env.SIYUAN_NATIVE_WORKSPACE;
const proof = native ? 'dist/siyuan-native' : 'dist/siyuan-host';
mkdirSync(proof, { recursive: true });
const base = native ? 'http://127.0.0.1:16827' : 'http://127.0.0.1:38175';
const plugin = 'siyuan-schematic-harness';
const { server, pairing } = createService();

const desktop = 'https://127.0.0.1:16827/stage/build/app/';
const browser = native
  ? await chromium.connectOverCDP('http://127.0.0.1:16828', { noDefaults: true })
  : await chromium.launch({
      executablePath: process.env.SCHEMATIC_EDITOR_BROWSER,
      args: ['--renderer-process-limit=2', '--disable-gpu', '--disable-background-networking'],
    });
const page = native
  ? browser
      .contexts()[0]
      .pages()
      .find((p) => p.url().startsWith(desktop))
  : await browser.newPage({ viewport: { width: 1450, height: 950 }, locale: 'en-US' });
page.setDefaultTimeout(10000);
page.on('pageerror', (e) => console.error('browser', e.message.slice(0, 160)));
page.on('console', (msg) => {
  if (msg.type() === 'error' && /schematic|plugin|refused/i.test(msg.text()))
    console.log('console', msg.text().slice(0, 200));
});
page.on('dialog', (d) => {
  console.log('dialog', d.type(), d.message().slice(0, 64));
  return d.message().startsWith('切换版本') ? d.accept() : d.dismiss();
});
const api = async (path, data = {}) => {
  const response = await page.request.post(base + '/api/' + path, {
    data,
    maxRedirects: 0,
    timeout: 15000,
  });
  if (response.status() !== 200) throw Error(path + ' HTTP ' + response.status());
  const result = await response.json();
  if (result.code !== 0) throw Error(path + ' status ' + result.code);
  return result.data;
};
try {
  server.listen(47831, '127.0.0.1');
  await once(server, 'listening');
  const electron = native
    ? await page.evaluate(() => navigator.userAgent.match(/Electron\/([\d.]+)/)?.[1])
    : undefined;
  if (native) assert.ok(electron);
  else
    await api('system/loginAuth', {
      authCode: readFileSync(process.env.SIYUAN_FIXTURE_LOGIN, 'utf8').trim(),
      captcha: '',
      rememberMe: false,
    });
  const version = await api('system/version');
  console.log('version', version);
  const file = async (path) => {
    const response = await page.request.post(base + '/api/file/getFile', {
      data: { path },
      maxRedirects: 0,
    });
    assert.equal(response.status(), 200);
    return response.body();
  };
  // Require an out-of-band marker before trusting plugins or creating notes.
  const marker = JSON.parse(await file('/data/schematic-host-fixture.json'));
  assert.equal(marker.purpose, 'schematic-harness-disposable-test');
  const pluginDigest = digest(await file('/data/plugins/' + plugin + '/index.js'));
  assert.equal(pluginDigest, digest(readFileSync('plugins/siyuan/plugin.cjs')));
  const info = await api('system/getWorkspaceInfo');
  assert.equal(info.workspaceDir, native || '/siyuan/workspace');
  const wait = async (fn) => {
    for (let i = 0; i < 35; i++) {
      const result = await fn();
      if (result) return result;
      await delay(300);
    }
    throw Error('Host readback timeout');
  };
  const notebooks = (await api('notebook/lsNotebooks')).notebooks;
  console.log('initial notebook count', notebooks.length);
  const title = 'HarnessFixture';
  assert.ok(notebooks.every((n) => n.name === title || (native && n.name === 'My Notebook')));
  let notebook = notebooks.find((n) => n.name === title)?.id;
  if (!notebook) {
    notebook = (await api('notebook/createNotebook', { name: title })).notebook.id;
    await wait(async () =>
      (await api('notebook/lsNotebooks')).notebooks.some((n) => n.id === notebook && !n.closed),
    );
  }
  assert.match(notebook, /^\d{14}-[a-z0-9]{7}$/);
  await api('setting/setBazaar', { trust: true });
  const enabled = await api('petal/setPetalEnabled', { packageName: plugin, enabled: true });
  assert.equal(enabled.enabled, true);
  console.log('plugin enabled');
  const label = 'Circuit' + Date.now();
  const data = await api('filetree/createDocWithMd', {
    notebook,
    path: '/' + label,
    markdown: 'Before schematic\n\nTarget\n\nAfter schematic',
  });
  const id = typeof data === 'string' ? data : data.id;
  assert.match(id, /^\d{14}-[a-z0-9]{7}$/);
  console.log('fixture', id);
  await page.goto((native ? desktop : base + '/') + '?id=' + id, {
    waitUntil: 'domcontentloaded',
    timeout: 30000,
  });
  await page.waitForFunction(
    () => window.siyuan?.ws?.app?.plugins?.some((p) => p.name === 'siyuan-schematic-harness'),
    null,
    { timeout: 45000 },
  );

  const target = page
    .locator('.protyle-wysiwyg [data-type="NodeParagraph"]:visible')
    .filter({ hasText: 'Target' })
    .last();
  await target.waitFor({ timeout: 30000 });
  const targetId = await target.getAttribute('data-node-id');
  await target.locator('[contenteditable=true]').first().click();
  await page.keyboard.press('End');
  await page.keyboard.type(' /schematic', { delay: 85 });
  await page.getByText('插入原理图', { exact: true }).last().click();
  const frame = page.frameLocator('iframe[src*="embed=siyuan"]:visible').last();
  async function pair() {
    await frame.locator('#code').fill(pairing);
    await frame.locator('#pair').click();
    await frame.locator('#canvas svg').waitFor();
  }
  if (native) {
    const skip = page
      .locator('.onboarding')
      .getByText('Skip and start writing', { exact: true })
      .last();
    if (await skip.isVisible()) {
      await skip.click();
      await skip.waitFor({ state: 'hidden' });
    }
  }
  await pair();
  console.log('slash opens tab; anchor', targetId);
  await frame.locator('#sample').click();
  await frame.locator('[data-part="0"]').waitFor();
  await frame.locator('#save').click();
  await page.getByText('已保存至笔记', { exact: true }).last().waitFor({ timeout: 12000 });

  const imageId = await wait(
    async () =>
      (
        await api('query/sql', {
          stmt:
            "SELECT id FROM blocks WHERE root_id='" +
            id +
            "' AND type='p' AND ial LIKE '%custom-schematic-image%'",
        })
      )[0]?.id,
  );
  const attrs = () => api('attr/getBlockAttrs', { id: imageId });
  const first = await attrs();
  const anchor = await api('block/getBlockKramdown', { id: targetId });
  console.log('anchor', anchor.kramdown.split('\n')[0], 'saved image', imageId);
  const loadNote = async () => {
    await page.goto((native ? desktop : base + '/') + '?id=' + id, {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
    const img = page
      .locator('[data-node-id="' + imageId + '"] img[src*="schematic-harness"]:visible')
      .last();
    await img.waitFor({ timeout: 30000 });
    await wait(() => img.evaluate((el) => el.complete && el.naturalWidth > 0));
    const box = await img.boundingBox();
    assert.ok(box.width > 300 && box.height > 100);
    console.log('image dimensions', box.width, box.height);
    return img;
  };
  const image = await loadNote();
  assert.equal(
    await image.evaluate((el) => el.closest('[data-node-id]').getAttribute('custom-data-assets')),
    first['custom-data-assets'],
  );
  assert.equal(
    await image.evaluate(
      (el) => el.closest('[data-node-id]').previousElementSibling?.dataset.nodeId,
    ),
    targetId,
  );
  assert.match(first['custom-schematic-image'], /\.svg$/);
  const svg = await page.request.get(base + '/' + first['custom-schematic-image']);
  const savedSvg = await svg.text();
  assert.match(savedSvg, /@font-face[^<]*JetBrains Maple Mono/);
  assert.match(savedSvg, />R1<\/text>/);
  assert.match(savedSvg, />1 kΩ<\/text>/);
  writeFileSync(proof + '/saved.svg', savedSvg);
  assert.match(savedSvg, /<svg[^>]*><rect [^>]*fill="#fff"/);
  await page.mouse.move(5, 5);
  await page.screenshot({ path: proof + '/insert.png' });
  const rect = await image.boundingBox();
  await page.mouse.click(rect.x + rect.width * 0.3, rect.y + rect.height * 0.4, {
    button: 'right',
  });
  await page.getByText('Plugin', { exact: true }).last().hover();
  await page.getByText('编辑原理图', { exact: true }).last().click();
  await pair();
  await frame.locator('[data-part="0"]').waitFor();
  assert.equal(await frame.locator('[data-part]').count(), 3);
  await api('attr/setBlockAttrs', { id: imageId, attrs: { 'custom-test': 'keep' } });
  const resistor = frame.locator('[data-part="1"]');
  const before = await resistor.getAttribute('transform');
  await page.screenshot({ path: proof + '/edit.png' });
  await resistor.locator('path').first().click();
  await frame.getByRole('button', { name: '旋转 R', exact: true }).click();
  assert.notEqual(await resistor.getAttribute('transform'), before);
  await page
    .locator('iframe[src*="embed=siyuan"]:visible')
    .last()
    .locator('..')
    .locator('select')
    .selectOption('png');
  await frame.locator('#save').click();

  await frame.getByText('已保存至笔记', { exact: true }).waitFor();
  const second = await wait(async () => {
    const row = await attrs();
    return row['custom-data-assets'] !== first['custom-data-assets'] && row;
  });
  console.log('update', second['custom-test'], second['custom-schematic-image']);
  assert.equal(second['custom-test'], 'keep');
  assert.equal(anchor.kramdown.split('\n')[0].trim(), 'Target');
  assert.match(second['custom-schematic-image'], /\.png$/);
  const png = await page.request.get(base + '/' + second['custom-schematic-image']);
  assert.equal((await png.body()).subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  const asset = async (row) => {
    const response = await page.request.get(base + '/' + row['custom-data-assets']);
    assert.equal(response.status(), 200);
    return response.json();
  };
  const a = await asset(first),
    b = await asset(second);
  assert.equal(b.previous, first['custom-data-assets']);
  assert.deepEqual(a.ir, b.ir);
  assert.equal(b.layout.parts[1].rotation, 90);
  await page
    .getByText('打开上一版本', { exact: true })
    .filter({ visible: true })
    .last()
    .click({ timeout: native ? 120000 : 10000 });
  await wait(async () => (await resistor.getAttribute('transform')) === before);
  console.log('history OK');
  await frame.locator('#save').click();
  const third = await wait(async () => {
    const row = await attrs();
    return row['custom-data-assets'] !== second['custom-data-assets'] && row;
  });
  const c = await asset(third);
  assert.deepEqual(c.layout, a.layout);
  assert.equal(c.previous, second['custom-data-assets']);
  console.log('restored');
  await api('petal/setPetalEnabled', { packageName: plugin, enabled: false });
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  const offline = await loadNote();
  await page.mouse.move(5, 5);
  assert.ok((await offline.getAttribute('src')).includes(third['custom-schematic-image']));
  const savedPng = await page.request.get(base + '/' + third['custom-schematic-image']);
  assert.equal((await savedPng.body()).subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  writeFileSync(proof + '/saved.png', await savedPng.body());
  assert.equal(
    await page.evaluate(() =>
      window.siyuan.ws.app.plugins.some((p) => p.name === 'siyuan-schematic-harness'),
    ),
    false,
  );
  console.log('offline OK');
  await page.screenshot({ path: proof + '/offline.png' });
  const report = {
    version,
    electron,
    browser: browser.version(),
    pluginDigest,
    document: id,
    anchor: targetId,
    imageId,
    images: [first, second, third].map((row) => row['custom-schematic-image']),
    rotations: [a, b, c].map((row) => row.layout.parts[1].rotation),
    preserved: second['custom-test'],
    offline: !server.listening,
  };
  writeFileSync(proof + '/result.json', JSON.stringify(report, null, 2) + '\n');
  console.log('PASS', report);
} finally {
  await browser.close();
  if (server.listening) {
    server.closeAllConnections();
    server.close();
  }
}
