// Drive native Edge and Node from WSL. The service and Lean stay on the
// Linux loopback interface. The disposable pairing code only crosses stdin.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { release } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

async function drive() {
  const { createService } = await import('../apps/server/index.js');
  const node = process.env.SCHEMATIC_WINDOWS_NODE;
  const out = resolve(process.argv[2]);
  assert.ok(
    node?.startsWith('/mnt/') && node.endsWith('/node.exe'),
    'Set SCHEMATIC_WINDOWS_NODE to a mounted Windows node.exe',
  );
  const win = (p) => execFileSync('wslpath', ['-w', p], { encoding: 'utf8' }).trim();
  mkdirSync(out);
  const { server, pairing } = createService();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const child = spawn(node, [win(fileURLToPath(import.meta.url))], {
      stdio: ['pipe', 'inherit', 'inherit'],
    });
    const ready = once(child, 'exit');
    child.stdin.end(
      JSON.stringify({
        pairing,
        port: server.address().port,
        out: win(out),
        library: win(realpathSync('node_modules/playwright-core/index.mjs')),
        fixture: readFileSync('docs/evidence/hdl/frontend/user.v', 'utf8'),
      }),
    );
    assert.deepEqual(await ready, [0, null]);
    const { replayProof } = await import('../packages/hdl/proof.js');
    await replayProof(JSON.parse(readFileSync(join(out, 'edge.proof.json'))));
    console.log('Browser proof replayed on Linux');
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

async function check() {
  assert.equal(process.platform, 'win32');
  let data = '';
  for await (const piece of process.stdin) data += piece.toString();
  const { pairing, port, library, out, fixture } = JSON.parse(data);
  const { chromium } = await import(pathToFileURL(library));
  const browser = await chromium.launch({
    channel: 'msedge',
    headless: true,
    args: ['--no-proxy-server'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1460, height: 1024 } });
    const base = 'http://127.0.0.1:' + port;
    await page.route('**/*', (route) =>
      new URL(route.request().url()).origin === base ? route.continue() : route.abort(),
    );
    const failures = [];
    page.on('pageerror', (e) => failures.push(e.message));
    await page.goto(base, { waitUntil: 'load' });
    await page.fill('#code', pairing);
    await page.click('#pair');
    await page.waitForSelector('#canvas svg');
    await page.click('#hdlRead');
    await page.fill('#hdlText', fixture);
    await page.selectOption('#hdlMode', 'packages');
    await page.click('#hdlApply');
    await page.waitForSelector('#hdlInput', { state: 'hidden' });
    await page.click('#save');
    await page.locator('#state').filter({ hasText: 'r1' }).waitFor();
    await page.click('#hdlOpen');
    await page.selectOption('#hdlStyle', 'assign');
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
    assert.equal(record.reference, fixture);
    assert.deepEqual(record.axioms, []);
    writeFileSync(join(out, 'edge.proof.json'), JSON.stringify(record, null, 2) + '\n', {
      flag: 'wx',
    });
    await page.locator('#hdl').screenshot({ path: join(out, 'edge.png') });
    await page.setInputFiles('#hdlReference', {
      name: 'different.v',
      mimeType: 'text/plain',
      buffer: Buffer.from(fixture.replace('A | B', 'A & B')),
    });
    await page.locator('#hdlReferenceName').filter({ hasText: 'different.v' }).waitFor();
    assert.ok(await page.isHidden('#hdlProofDownload'));
    await page.click('#hdlPreview');
    await page.locator('#hdlChecks').filter({ hasText: 'FAIL' }).waitFor();
    const button = page.locator('#hdlDifferences button').filter({ hasText: '定位引脚' }).first();
    const pin = await button.textContent();
    await button.click();
    await page.waitForSelector('[data-highlight]');
    await page.locator('#canvas').screenshot({ path: join(out, 'edge-pin.png') });
    assert.deepEqual(failures, []);
    const report = {
      platform: process.platform,
      release: release(),
      node: process.version,
      edge: browser.version(),
      client: 'Windows',
      service: 'WSL',
      style: 'assign',
      revision: 1,
      proof: record.hashes['actual.v'],
      pin,
    };
    writeFileSync(join(out, 'windows.json'), JSON.stringify(report, null, 2) + '\n', {
      flag: 'wx',
    });
    console.log(report);
  } finally {
    await browser.close();
  }
}
if (process.platform === 'win32') await check();
else await drive();
