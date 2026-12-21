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
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#svg')]);
    assert.match(download.suggestedFilename(), /svg$/);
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
