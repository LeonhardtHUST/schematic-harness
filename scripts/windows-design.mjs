// Drive an isolated Electron window and Node from WSL. The service and Lean stay on the
// Linux loopback interface. The disposable pairing code only crosses stdin.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { release, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const save = (path, data) =>
  writeFileSync(path, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
const filename = (kind) => kind + (kind === 'scalar' ? '.proof.json' : '.design.json');
const windowEntry = `
const {app,BrowserWindow,session}=require('electron');
const path=require('node:path');
app.disableHardwareAcceleration();
app.setPath('userData',process.env.HARNESS_PROFILE);
app.whenReady().then(()=>{
  const web=session.defaultSession;
  web.setPermissionRequestHandler((_wc,_p,allow)=>allow(false));
  web.webRequest.onBeforeRequest((request,reply)=>{
    reply({cancel:new URL(request.url).origin!==process.env.HARNESS_ORIGIN});
  });
  globalThis.downloads=[];
  web.on('will-download',(_event,file)=>{
    const dest=path.join(process.env.HARNESS_PROFILE,'download'+globalThis.downloads.length+'.json');
    file.setSavePath(dest);
    file.once('done',(_event,status)=>globalThis.downloads.push({dest,status}));
  });
  const win=new BrowserWindow({
    width:1460,height:1024,useContentSize:true,show:false,
    webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false,offscreen:true},
  });
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  globalThis.testWindow=win;
  win.loadURL("about:blank");
});
`;
async function drive() {
  const { createService } = await import('../apps/server/index.js');
  const node = process.env.SCHEMATIC_WINDOWS_NODE;
  const exe = process.env.SCHEMATIC_WINDOWS_ELECTRON;
  assert.ok(
    exe?.startsWith('/mnt/') && exe.endsWith('/electron.exe'),
    'Expected dedicated electron.exe',
  );
  const suites = process.argv.slice(3);
  if (!suites.length) suites.push('scalar', 'hierarchy', 'composition');
  assert.ok(suites.every((s) => ['scalar', 'composition', 'hierarchy'].includes(s)));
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
        exe: win(exe),
        suites,
        pipeline: readFileSync('docs/evidence/hdl/composition/pipeline.sv', 'utf8'),
        choose: readFileSync('docs/evidence/hdl/elaboration/choose.v', 'utf8'),
        port: server.address().port,
        out: win(out),
        library: win(realpathSync('node_modules/playwright-core/index.mjs')),
        fixture: readFileSync('docs/evidence/hdl/frontend/user.v', 'utf8'),
      }),
    );
    assert.deepEqual(await ready, [0, null]);
    for (const suite of suites) {
      const proof = JSON.parse(readFileSync(join(out, filename(suite)), 'utf8'));
      if (suite === 'scalar') {
        const { replayProof } = await import('../packages/hdl/proof.js');
        await replayProof(proof);
      } else {
        const { replayDesign } = await import('../packages/hdl/design.js');
        await replayDesign(proof);
      }
      console.log('Replayed on Linux', suite);
    }
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

async function download(app, page, button) {
  const index = await app.evaluate(() => globalThis.downloads.length);
  await page.click(button);
  for (let i = 0; i < 100; i++) {
    const result = await app.evaluate((_, n) => globalThis.downloads[n], index);
    if (result) {
      assert.equal(result.status, 'completed');
      return JSON.parse(readFileSync(result.dest, 'utf8'));
    }
    await delay(100);
  }
  throw Error('Missing download for ' + button);
}

async function capture(app, page, selector, file) {
  await page.evaluate(() => document.fonts.ready.then(() => true));
  const box = await page.locator(selector).boundingBox();
  const rect = Object.fromEntries(Object.entries(box).map(([k, v]) => [k, Math.round(v)]));
  const bytes = await app.evaluate(async (_, rect) => {
    const image = await globalThis.testWindow.webContents.capturePage(rect, { stayHidden: true });
    return image.toPNG().toString('base64');
  }, rect);
  assert.ok(bytes.length > 1000);
  writeFileSync(file, Buffer.from(bytes, 'base64'), { flag: 'wx' });
}

async function scalar(app, page, { fixture, out }) {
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
  const record = await download(app, page, '#hdlProofDownload');
  assert.equal(record.source, await page.inputValue('#hdlSource'));
  assert.equal(record.reference, fixture);
  assert.deepEqual(record.axioms, []);
  assert.ok(record.physical?.length > 0 && record.goals.includes('Pins.bound'));
  save(join(out, filename('scalar')), record);
  await capture(app, page, '#hdl', join(out, 'scalar.png'));
  await page.click('#hdlClose');
  return {
    revision: 1,
    scope: 'diagram-export-reference',
    pins: record.hashes['physical.json'],
    targets: record.goals.length,
  };
}
async function design(app, page, { pipeline, choose, out }, kind) {
  const composition = kind === 'composition';
  const source = composition ? pipeline : choose;
  const top = composition ? 'pipeline' : 'choose';
  const param = composition ? 'W=2' : 'MODE=1';
  await page.click('#designOpen');
  await page.selectOption('#designKind', kind);
  await page.fill('#designTop', top);
  await page.fill('#designParams', param);
  await page.selectOption('#designMode', 'packages');
  await page.fill('#designText', source);
  const waitForProof = async () => {
    await page
      .locator('#designStatus')
      .filter({ hasText: /PROVED|未完成|未启用/ })
      .waitFor({ timeout: 600000 });
    const status = await page.textContent('#designStatus');
    assert.match(status, /PROVED/);
    return status;
  };
  await page.click('#designApply');
  const draft = await waitForProof();
  await page.click('#designClose');
  await page.click('#save');
  await page.locator('#state').filter({ hasText: 'r1' }).waitFor();
  await capture(app, page, '#canvas', join(out, top + '.png'));
  await page.click('#designOpen');
  assert.equal(await page.inputValue('#designText'), source);
  await page.click('#designVerify');
  const status = await waitForProof();
  const record = await download(app, page, '#designDownload');
  assert.equal(record.scope, composition ? 'source-ir-pins' : 'source-ir');
  assert.equal(record.binding.document.revision, 1);
  assert.deepEqual(record.spec, { kind, top, source, params: [param], mode: 'packages' });
  assert.deepEqual(
    record.proofs.map((p) => p.suite),
    composition
      ? ['composition', 'sequential-diagram', 'temporal-json', 'artifact-json']
      : ['elaboration', 'elaboration-json'],
  );
  for (const p of record.proofs) assert.deepEqual(p.axioms, []);
  assert.ok(
    record.proofs[0].goals.includes(
      composition ? 'CompositionProof.correct' : 'Hierarchy.Design.verified',
    ),
  );
  save(join(out, filename(kind)), record);
  await capture(app, page, '#design', join(out, kind + '.png'));
  await page.fill('#designParams', composition ? 'W=3' : 'MODE=0');
  assert.ok(await page.isHidden('#designDownload'));
  await page.click('#designClose');
  return {
    draft,
    status,
    revision: 1,
    scope: record.scope,
    hashes: record.binding.hashes,
    targets: record.proofs.map((p) => p.goals.length),
  };
}
async function check() {
  process.stdin.setEncoding('utf8');
  let input = '';
  for await (const part of process.stdin) input += part;
  const data = JSON.parse(input);
  const { pairing, port, out, suites, library, exe } = data;
  const { _electron } = await import(pathToFileURL(library));
  const base = 'http://127.0.0.1:' + port;
  const profile = mkdtempSync(join(tmpdir(), 'schematic-electron-'));
  let app;
  try {
    const entry = join(profile, 'main.cjs');
    writeFileSync(entry, windowEntry, { flag: 'wx' });
    app = await _electron.launch({
      executablePath: exe,
      cwd: profile,
      args: [
        '--user-data-dir=' + profile,
        '--no-proxy-server',
        '--force-device-scale-factor=1',
        entry,
      ],
      env: { ...process.env, HARNESS_PROFILE: profile, HARNESS_ORIGIN: base },
    });
    const page = await app.firstWindow({ timeout: 30000 });
    page.setDefaultTimeout(30000);
    const failures = [];
    page.on('pageerror', (e) => failures.push(e.message));
    await page.goto(base, { waitUntil: 'load' });
    await page.fill('#code', pairing);
    await page.click('#pair');
    await page.waitForSelector('#canvas svg');
    console.log('Electron paired');
    const report = {
      platform: process.platform,
      release: release(),
      node: process.version,
      electron: await app.evaluate(() => process.versions.electron),
      chrome: await app.evaluate(() => process.versions.chrome),
      service: 'WSL',
    };
    for (const suite of suites) {
      report[suite] = await (suite === 'scalar' ? scalar : design)(app, page, data, suite);
      console.log(suite, report[suite]);
    }
    assert.deepEqual(failures, []);
    save(join(out, 'windows.json'), report);
  } finally {
    await app?.close();
    rmSync(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
  }
}
if (process.platform === 'win32') await check();
else await drive();
