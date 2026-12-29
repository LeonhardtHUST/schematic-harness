import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createService } from '../apps/server/index.js';
const executablePath = process.env.SCHEMATIC_EDITOR_BROWSER;
test(
  'Web pairing, editing, revision, reload, text and SVG',
  { skip: !executablePath, timeout: 120000 },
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
    page.setDefaultTimeout(20000);
    page.on('pageerror', (e) => console.error(e.message));
    page.on('dialog', (d) => d.accept());
    await page.goto('http://127.0.0.1:' + server.address().port);
    await page.fill('#code', pairing);
    await page.click('#login button');
    await page.waitForSelector('#canvas svg');
    await page.click('#save');
    await page.waitForSelector('#list button');
    await page.getByRole('button', { name: '电感', exact: true }).click();
    await page.click('#save');
    await page.waitForFunction(() => document.querySelector('#state').textContent.startsWith('r2'));
    await page.reload();
    await page.waitForSelector('#canvas svg');
    assert.equal((await page.locator('#canvas [data-part]').count()) >= 4, true);
    await page.click('#draw');
    await page.waitForFunction(() => document.querySelector('#title').value === 'LOWPASS');
    const outlines = () =>
      page
        .locator('#canvas [data-part] path')
        .evaluateAll((paths) => paths.map((p) => p.getAttribute('d')));
    const original = await outlines();
    assert.ok(original.some((d) => d.startsWith('M-28 -10L28 -10')));
    await page.selectOption('#preset', 'ieee-classic');
    const classic = await outlines();
    const zigzag = classic.find((d) => d.startsWith('M-28 0L-24 0L-20 -10L-12 10'));
    assert.ok(zigzag);
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#svg')]);
    assert.match(download.suggestedFilename(), /svg$/);
    assert.ok((await readFile(await download.path(), 'utf8')).includes('d="' + zigzag + '"'));
    await page.selectOption('#preset', 'default');
    assert.deepEqual(await outlines(), original);
    if (process.env.SCHEMATIC_SCREENSHOT)
      await page.screenshot({ path: process.env.SCHEMATIC_SCREENSHOT });
  },
);

test(
  'SiYuan bridge edits a portable project and returns SVG to the initiating parent',
  { skip: !executablePath, timeout: 120000 },
  async (t) => {
    const { createServer } = await import('node:http');
    const { server, pairing } = createService();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = 'http://127.0.0.1:' + server.address().port;
    const host = createServer((req, res) => {
      res.setHeader('content-type', 'text/html');
      res.end(`<script>
 window.onmessage=e=>{
  if(e.origin!=='${origin}')return
  if(e.data.type==='schematic:ready')e.source.postMessage({type:'schematic:open',project:null},e.origin)
  if(e.data.type==='schematic:save')window.saved=e.data
 }
 </script><iframe sandbox="allow-scripts allow-same-origin allow-downloads allow-modals" src="${origin}/?embed=siyuan" width="1200" height="850"></iframe>`);
    });
    host.listen(0, '127.0.0.1');
    await once(host, 'listening');
    t.after(() => {
      for (const s of [host, server]) {
        s.closeAllConnections();
        s.close();
      }
    });
    const browser = await chromium.launch({ executablePath });
    t.after(() => browser.close());
    const page = await browser.newPage();
    page.on('pageerror', (e) => console.error(e.message));
    await page.goto('http://127.0.0.1:' + host.address().port);
    const frame = page.frameLocator('iframe');
    await frame.locator('#code').fill(pairing);
    await frame.locator('#login button').click();
    await frame.locator('#canvas svg').waitFor();
    await frame.locator('#sample').click();
    await frame.locator('[data-part="0"]').waitFor();
    await frame.locator('#save').click();
    await page.waitForFunction(() => window.saved);
    const { project, svg } = await page.evaluate(() => window.saved);
    assert.equal(project.ir.components.length, 3);
    assert.match(svg, /pending verification/);
  },
);

test(
  'Independent labels, keyboard save, narrow panels and embedded font coverage',
  { skip: !executablePath, timeout: 60000 },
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
    page.setDefaultTimeout(9000);
    await page.goto('http://127.0.0.1:' + server.address().port);
    await page.fill('#code', pairing);
    await page.click('#pair');
    const label = page.locator('[data-label="value"][data-index="1"]');
    await label.waitFor();
    const ref = page.locator('[data-label="ref"][data-index="1"]');
    const original = await ref.getAttribute('x');
    for (const el of [ref, label, page.locator('#source'), page.locator('#raw')]) {
      assert.match(
        await el.evaluate((e) => getComputedStyle(e).fontFamily),
        /JetBrains Maple Mono/,
      );
    }
    assert.ok(
      await page.evaluate(
        async () =>
          (await document.fonts.load('14px "JetBrains Maple Mono"', 'R1 1 kΩ µF')).length > 0,
      ),
    );
    const family = (selector) =>
      page
        .locator(selector)
        .first()
        .evaluate((e) => getComputedStyle(e).fontFamily);
    assert.match(await family('#save'), /^"HarmonyOS Sans SC"/);
    for (const selector of [
      '#code',
      '#models',
      '#nets div',
      '#canvas button[draggable]:last-child',
    ])
      assert.match(await family(selector), /^"JetBrains Mono", "HarmonyOS Sans SC"/);
    await page.click('[data-action=components_csv]');
    await page.locator('#result.structured').waitFor();
    assert.match(await family('#result'), /JetBrains Maple Mono/);
    const box = await label.boundingBox(),
      x = box.x + box.width / 2,
      y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 42, y + 52, { steps: 6 });
    await page.mouse.up();
    const moved = await label.getAttribute('y');
    assert.equal(await ref.getAttribute('x'), original);
    await page.keyboard.press('Control+s');
    await page.waitForFunction(() => document.querySelector('#state').textContent.startsWith('r1'));
    await page.locator('#result.structured').waitFor({ state: 'hidden' });
    assert.match(await family('#result'), /^"HarmonyOS Sans SC"/);
    await page.reload();
    assert.equal(await label.getAttribute('y'), moved);
    await label.click();
    await page.getByRole('button', { name: '自动标注' }).click();
    assert.notEqual(await label.getAttribute('y'), moved);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.locator('#library').waitFor({ state: 'hidden' });
    await page.click('#libraryToggle');
    assert.ok(await page.locator('#library').isVisible());
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#libraryToggle').getAttribute('aria-expanded'), 'false');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  },
);
