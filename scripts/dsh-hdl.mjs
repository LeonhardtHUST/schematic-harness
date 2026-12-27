// Explicit developer smoke test. Start a fresh DSH Web profile and an in-memory
// harness, with no inherited DSH session, model credentials or workspace.
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { networkInterfaces, tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from 'playwright-core';
import { createService } from '../apps/server/index.js';
import { createClient } from '../packages/client/index.js';
import { compareLogic } from '../packages/equivalence/index.js';
import { readVerilog } from '../packages/hdl/read-verilog.js';

const { SCHEMATIC_DSH_REPO: repo, SCHEMATIC_EDITOR_BROWSER: executablePath } = process.env;
const cli = process.env.SCHEMATIC_DSH_CLI;
assert.ok(cli && isAbsolute(cli), 'Set SCHEMATIC_DSH_CLI to an installed DSH executable');
// Chromium suspends DSH's connection on loopback-only networks. fixture0 is
// an unconnected dummy device, with no peer or route outside the test.
assert.deepEqual(Object.keys(networkInterfaces()).sort(), ['fixture0', 'lo']);
assert.equal(
  JSON.parse(execFileSync('ip', ['-j', '-d', 'link', 'show', 'fixture0']))[0].linkinfo.info_kind,
  'dummy',
);
assert.ok(
  repo && isAbsolute(repo) && executablePath && isAbsolute(executablePath),
  'Set SCHEMATIC_DSH_REPO and SCHEMATIC_EDITOR_BROWSER to trusted absolute paths',
);
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const clientHash = digest(readFileSync(join(repo, 'dist/client.js')));
const nand = process.argv[3] === '--nand';
const native = process.env.SCHEMATIC_DSH_NATIVE === '1';
assert.equal(
  process.argv.length,
  nand ? 4 : 3,
  'Expected a new output directory and optional --nand',
);
const half = readFileSync(new URL('../docs/evidence/hdl/examples/half.v', import.meta.url), 'utf8');
const source = nand
  ? readFileSync(new URL('../docs/evidence/hdl/dsh/half-nand.v', import.meta.url), 'utf8')
  : half;
const expected = readVerilog(half).logic;
const out = process.argv[2];
assert.ok(out, 'Provide a new output directory');
mkdirSync(out);
const dir = mkdtempSync(join(tmpdir(), 'hdl-dsh-'));
const cwd = join(dir, 'workspace');
mkdirSync(cwd);
const env = {
  DSH_HOME: join(dir, 'dsh'),
  PATH: dirname(process.execPath) + ':' + process.env.PATH,
  HOME: dir,
  LANG: 'C.UTF-8',
};
const options = { cwd, env };
const dsh = (...args) => execFileSync(cli, args, { ...options, timeout: 90000, encoding: 'utf8' });
const profile = ['--profile', 'verification'];
const { server, pairing } = createService();
let host, browser;
try {
  // The downstream plugin uses this specific loopback address. Abort on EADDRINUSE.
  server.listen(47831, '127.0.0.1');
  await once(server, 'listening');
  const web = createClient();
  await web.pair(pairing);
  const { ir, contract, logic, status } = await web.operate('import_verilog', undefined, {
    source,
    mode: nand ? 'packages' : 'gates',
  });
  assert.equal(status, 'PASS');
  assert.deepEqual(compareLogic(expected, logic), { status: 'PASS', checked: 4 });
  if (nand) {
    assert.deepEqual(
      ir.components.map((part) => part.value),
      ['SN74HC00N', 'SN74HC00N'],
    );
  }
  const row = await web.save({ title: 'hdl-half', project: { ir } });
  const version = dsh('--version').trim();
  dsh(...profile, '--from-default-profile', 'web', '--dump-config');
  dsh('plugin', ...profile, 'add', '--offline', '--ignore-scripts', 'link:' + repo);
  assert.ok(
    /name: dsh-electronic-schematic/.test(dsh(...profile, '--dump-config')),
    'DSH plugin was not loaded',
  );
  console.log({ version, clientHash });
  host = spawn(cli, [...profile, '--no-open', '--host', '127.0.0.1', '--port', '0'], {
    ...options,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  // Only consume the private, single-process browser handoff. Never log the URL.
  const ready = createInterface({ input: host.stdout });
  const timeout = setTimeout(() => ready.close(), 180000);
  let start;
  for await (const line of ready) {
    if (line.startsWith('dsh web: http://127.0.0.1:')) {
      start = line.slice('dsh web: '.length);
      break;
    }
  }
  clearTimeout(timeout);
  assert.ok(start, 'DSH startup failed');
  assert.equal(new URL(start).hostname, '127.0.0.1');
  browser = await chromium.launch({ executablePath, env });
  const page = await browser.newPage({ viewport: { width: 1512, height: 1000 }, locale: 'en-US' });
  page.setDefaultTimeout(30000);
  await page.addLocatorHandler(page.getByText(/^(Preview Notice|预览版说明)$/), () =>
    page.getByRole('button', { name: /^(Continue|继续)$/ }).click(),
  );
  await page.addLocatorHandler(
    page.getByRole('button', { name: /^(Configure later|稍后配置)$/ }),
    (b) => b.click(),
  );
  await page.addLocatorHandler(
    page.getByRole('heading', { name: /^(Get started|开始使用)$/ }),
    () =>
      page
        .getByRole('button', { name: /^(Close|关闭)$/ })
        .last()
        .click(),
  );
  page.on('dialog', (d) =>
    d.type() === 'confirm' &&
    /^(Replace the current IR|Save the current IR|将用最新图稿替换|将当前 IR 写入)/.test(
      d.message(),
    )
      ? d.accept()
      : d.dismiss(),
  );
  await page.goto(start).catch(() => {
    throw Error('DSH navigation failed');
  });
  await page
    .getByText(/^(Schematic workbench|原理图工作台)$/)
    .first()
    .waitFor();
  // Create an empty conversation through DSH's published Remote endpoints.
  const created = await page.evaluate(async (path) => {
    async function call(method, request) {
      const rpcId = crypto.randomUUID();
      const response = await fetch('/api/' + method, {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'client-request',
          rpcId,
          method,
          payload: { args: { request } },
        }),
      });
      if (!response.ok) throw Error(method + ' HTTP ' + response.status);
      const message = await response.json();
      if (message.rpcId !== rpcId || message.type !== 'server-response' || !message.result.ok)
        throw Error(method + ' did not return a successful response');
      return message.result.value;
    }
    const { workspace } = await call('workspace/create', { path });
    const { sessionId } = await call('session/create', { workspaceId: workspace.workspaceId });
    return sessionId;
  }, cwd);
  assert.equal(typeof created, 'string', 'DSH could not create an empty session');
  console.log('Empty DSH session created');
  await page.reload();
  assert.ok(await page.evaluate(() => navigator.onLine));
  await page
    .getByText(/^(Schematic workbench|原理图工作台)$/)
    .first()
    .click();
  const action = (name) => page.locator('[data-action="' + name + '"]');
  const revision = (n) => page.getByText('hdl-half r' + n, { exact: true }).waitFor();
  const editor = page.locator('[aria-labelledby="ses-editor-title"] textarea');
  const invite = page.locator('.ses-bar input[type=password]');
  await page.locator('.ses-bar select').first().selectOption(created);
  await page.locator('.ses-bar input[type=password]:enabled').waitFor();
  console.log('Session selected');
  const { code } = await web.call('invite', { id: row.id });
  await invite.fill(code).catch(() => {
    throw Error('Cannot fill connection code');
  });
  await action('document_pair').click();
  await revision(1);
  assert.ok(!(await invite.inputValue()), 'Pairing field was not cleared');
  console.log('DSH paired');
  await action('document_get').click();
  await page.waitForFunction(() =>
    document
      .querySelector('[aria-labelledby="ses-editor-title"] textarea')
      ?.value.includes('document_id'),
  );
  assert.deepEqual(JSON.parse(await editor.inputValue()), ir);
  console.log('DSH pulled');
  await action('edit_canvas').click();
  const part = page.locator('dialog [data-label="ref"][data-index="0"]');
  await part.scrollIntoViewIfNeeded();
  const box = await part.boundingBox();
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 115, y - 22, { steps: 5 });
  await page.mouse.up();
  await page.locator('.ses-page dialog').screenshot({ path: join(out, 'layout.png') });
  await page.getByRole('button', { name: /^(Apply edits|应用修改)$/ }).click();
  await action('document_save').click();
  await revision(2);
  console.log('DSH saved');
  const saved = await web.get(row.id);
  assert.equal(saved.revision, 2);
  assert.deepEqual(saved.project.ir, ir);
  assert.notDeepEqual(
    saved.project.layout.parts[0].labels?.ref,
    row.project.layout.parts[0].labels?.ref,
  );
  await web.save({ id: row.id, revision: 2, title: row.title, project: saved.project });
  await action('document_save').click();
  const conflict = page.locator('.ses-result').filter({ hasText: 'REVISION_CONFLICT' });
  await conflict.waitFor();
  assert.equal(JSON.parse(await conflict.textContent()).code, 'REVISION_CONFLICT');
  assert.equal((await web.get(row.id)).revision, 3);
  await action('document_get').click();
  await revision(3);
  const actual = JSON.parse(await editor.inputValue());
  assert.deepEqual(actual, ir);
  if (nand) {
    await action('render').click();
    const preview = page.locator('img.ses-preview');
    await preview.waitFor({ timeout: 10000 }).catch(async () => {
      const result = JSON.parse(await page.locator('.ses-result').textContent());
      throw Error('DSH preview unavailable: ' + result.code);
    });
    const captions = await preview.evaluate(async (img) => {
      await img.decode();
      const svg = decodeURIComponent(img.src.slice(img.src.indexOf(',') + 1));
      const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
      return Array.from(doc.querySelectorAll('text'), (node) => node.textContent.trim());
    });
    assert.equal(captions.filter((label) => label === 'SN74HC00N').length, 2);
    for (const label of ['U1', 'U2', 'VCC', 'GND', 'SUM', 'COUT'])
      assert.ok(captions.includes(label), 'DSH preview missing ' + label);
    await preview.screenshot({ path: join(out, 'preview.png') });
  }
  const report = {
    version,
    clientHash,
    browser: browser.version(),
    source: digest(source),
    ir: digest(JSON.stringify(actual)),
    changedLabel: saved.project.layout.parts[0].labels.ref,
    savedRevision: saved.revision,
    conflict: 'REVISION_CONFLICT',
    pulledRevision: 3,
    exports: [],
  };
  for (const style of ['assign', 'structural']) {
    const result = await web.operate('verilog', actual, { contract, style });
    assert.equal(result.source_execution, 'not-executed');
    const file = join(out, style + '.v');
    writeFileSync(file, result.source);
    const text = readFileSync(file, 'utf8');
    const comparison = compareLogic(expected, readVerilog(text).logic);
    assert.deepEqual(comparison, { status: 'PASS', checked: 4 });
    report.exports.push({ style, sha256: digest(text), ...comparison });
  }
  writeFileSync(join(out, 'result.json'), JSON.stringify(report, null, 2) + '\n');
  // The DSH editor and a separate Web workbench observe the same document.
  // The optional native panel and Web client query the same paired service.
  const verifier = createClient();
  await verifier.pair((await web.call('invite', { id: row.id })).code, 'dsh');
  const reference = readFileSync(join(out, 'structural.v'), 'utf8');
  const panel = page.locator('details[data-hdl]');
  async function checkNative(rev, source, pins = contract, expectedSource = reference) {
    if (!native) return;
    await page.bringToFront();
    if (!(await panel.evaluate((el) => el.open))) await panel.locator('summary').first().click();
    assert.equal(await panel.locator('[data-hdl-check]').count(), 0);
    await panel.locator('[data-hdl-contract]').fill(JSON.stringify(pins, null, 2));
    await panel.locator('[data-hdl-reference]').fill(expectedSource);
    const selector = panel.locator('[data-hdl-style]');
    if ((await selector.inputValue()) !== 'structural') await selector.selectOption('structural');
    console.log('DSH starting native verification r' + rev);
    await action('document_verify').click();
    const status = panel.locator('[data-hdl-status]');
    await status.locator('.ses-error, .ses-hint, [data-hdl-check]').first().waitFor();
    console.log('DSH r' + rev, await status.innerText());
    await status
      .locator('.ses-error, [data-hdl-check=hdlProof]')
      .first()
      .waitFor({ timeout: 185000 });
    const detail = await status.innerText();
    console.log('DSH panel r' + rev, detail);
    assert.equal(await status.locator('.ses-error').count(), 0, detail);
    const correct = rev === 3;
    assert.match(await panel.locator('[data-hdl-check=hdlReadback]').innerText(), /PASS/);
    assert.match(
      await panel.locator('[data-hdl-check=hdlComparison]').innerText(),
      correct ? /PASS/ : /FAIL/,
    );
    assert.match(
      await panel.locator('[data-hdl-check=hdlProof]').innerText(),
      correct ? /PROVED diagram-export-reference$/ : /PROVED diagram-export$/,
    );
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      panel.locator('[data-hdl-download=proof]').click(),
    ]);
    const proof = JSON.parse(readFileSync(await file.path()));
    assert.equal(proof.source, source);
    assert.equal(proof.reference, correct ? expectedSource : null);
    assert.deepEqual(proof.axioms, []);
    assert.ok(proof.goals.includes('UserCircuit.correct'));
    writeFileSync(join(out, 'r' + rev + '.proof.json'), JSON.stringify(proof, null, 2) + '\n');
    await panel.screenshot({ path: join(out, 'r' + rev + '.png') });
  }
  const query = { revision: 3, style: 'structural', reference, contract };
  const valid = await verifier.verifyDocument(row.id, query);
  assert.equal(valid.verification.proof.status, 'MATCHED');
  assert.equal(valid.verification.comparison.status, 'PASS');
  assert.equal(valid.verification.binding.sourceSha256, report.exports[1].sha256);
  await checkNative(3, valid.source);
  const workbench = await browser.newPage({ viewport: { width: 1480, height: 960 } });
  await workbench.goto('http://127.0.0.1:47831/?id=' + row.id);
  await workbench.fill('#code', pairing);
  await workbench.click('#pair');
  const review = async (rev) => {
    await workbench
      .locator('#state')
      .filter({ hasText: 'r' + rev })
      .waitFor();
    await workbench.click('#hdlOpen');
    await workbench.fill('#hdlContract', JSON.stringify(contract, null, 2));
    await workbench.selectOption('#hdlStyle', 'structural');
    await workbench.setInputFiles('#hdlReference', {
      name: 'r3.v',
      mimeType: 'text/plain',
      buffer: Buffer.from(reference),
    });
    await workbench.locator('#hdlReferenceName').filter({ hasText: 'r3.v' }).waitFor();
    await workbench.click('#hdlPreview');
    await workbench
      .locator('#hdlBinding')
      .filter({ hasText: '工程 r' + rev })
      .waitFor();
    const [file] = await Promise.all([
      workbench.waitForEvent('download'),
      workbench.click('#hdlReceipt'),
    ]);
    return JSON.parse(readFileSync(await file.path()));
  };
  assert.deepEqual(await review(3), valid.verification);
  const bad = await web.operate('import_verilog', undefined, {
    source: nand ? source.replace('COUT, t, t', 'COUT, t, A') : source.replace('A ^ B', 'A & B'),
    mode: nand ? 'packages' : 'gates',
  });
  assert.equal(bad.status, 'PASS');
  await editor.fill(JSON.stringify(bad.ir, null, 2));
  await action('document_save').click();
  await revision(4);
  await workbench.locator('#hdl').waitFor({ state: 'hidden' });
  assert.equal(await workbench.textContent('#hdlChecks'), '');
  await assert.rejects(verifier.verifyDocument(row.id, query), { code: 'REVISION_CONFLICT' });
  const changed = await verifier.verifyDocument(row.id, { ...query, revision: 4 });
  const failure = changed.verification;
  assert.equal(failure.proof.status, 'UNMATCHED');
  assert.equal(failure.comparison.status, 'FAIL');
  assert.deepEqual(failure.comparison.counterexample.differentOutputs, [nand ? 'COUT' : 'SUM']);
  assert.deepEqual(await review(4), failure);
  await workbench.locator('#hdl').screenshot({ path: join(out, 'difference.png') });
  const pin = nand ? 'U2.2' : 'G1.Y';
  if (native) {
    await checkNative(4, changed.source);
    await panel
      .locator('[data-hdl-pin="' + pin + '"]')
      .first()
      .click();
    await page.locator('dialog [data-highlight="' + pin + '"]').waitFor();
    await page.locator('.ses-page dialog').screenshot({ path: join(out, 'native-pin.png') });
  }
  if (nand) {
    assert.equal(failure.changedInput.pin, '2');
    assert.equal(failure.changedInput.component, 'U2');
    assert.deepEqual(failure.changedInput.expected, { signal: 'U1_A', value: 1 });
    assert.deepEqual(failure.changedInput.observed, { signal: 'A', value: 0 });
    assert.equal(failure.locations[0].pins.Y, '3');
  } else assert.equal(failure.changedInput, undefined);
  await workbench.getByRole('button', { name: '定位引脚 ' + pin }).click();
  await workbench.locator('[data-highlight="' + pin + '"]').waitFor();
  await workbench.locator('#canvas').screenshot({ path: join(out, 'pin.png') });
  writeFileSync(join(out, 'fault.v'), changed.source);
  writeFileSync(
    join(out, 'verification.json'),
    JSON.stringify(
      {
        version,
        clientHash,
        original: valid.verification,
        stale: 'REVISION_CONFLICT',
        failure,
        pin,
      },
      null,
      2,
    ) + '\n',
  );
  console.log('PASS: DSH r3 exports matched, r4 invalidated the proof and located ' + pin);
  if (native) {
    await page.bringToFront();
    await page
      .locator('.ses-page dialog')
      .getByRole('button', { name: /^(Discard edits|放弃修改)$/ })
      .click();
    await page.locator('.ses-page dialog').waitFor({ state: 'hidden' });
    const pair = readFileSync(
      new URL('../docs/evidence/hdl/frontend/pair.v', import.meta.url),
      'utf8',
    );
    const next = await web.operate('import_verilog', undefined, {
      source: pair,
      mode: nand ? 'packages' : 'gates',
    });
    assert.deepEqual(next.contract.outputAliases, { Z: 'Y' });
    await web.save({ id: row.id, revision: 4, title: row.title, project: { ir: next.ir } });
    await panel.locator('[data-hdl-status]').filter({ hasText: 'STALE' }).waitFor();
    console.log('DSH rejected the stale r4 result');
    assert.equal(await panel.locator('[data-hdl-download]').count(), 0);
    await action('document_get').click();
    await revision(5);
    const options = {
      revision: 5,
      style: 'structural',
      contract: next.contract,
      reference: pair.replace('nand (', 'and ('),
    };
    const shared = await verifier.verifyDocument(row.id, options);
    assert.deepEqual(shared.verification.comparison.counterexample.differentOutputs, ['Y', 'Z']);
    await checkNative(5, shared.source, options.contract, options.reference);
    const target = nand ? 'U1.3' : 'G1.Y';
    for (const output of ['Y', 'Z'])
      await panel
        .locator('[data-hdl-pin="' + target + '"][data-hdl-output="' + output + '"]')
        .waitFor();
    await panel.locator('[data-hdl-output=Z]').click();
    await page.locator('dialog [data-highlight="' + target + '"]').waitFor();
    writeFileSync(join(out, 'alias.json'), JSON.stringify(shared.verification, null, 2) + '\n');
    console.log('PASS: DSH detected stale r4 and located both aliases at ' + target);
  }
} finally {
  try {
    await browser?.close();
  } finally {
    if (host?.pid && host.exitCode === null && host.signalCode === null) {
      const stopped = once(host, 'exit');
      host.kill('SIGTERM');
      const timer = setTimeout(() => host.kill('SIGKILL'), 10000);
      await stopped;
      clearTimeout(timer);
    }
    server.closeAllConnections();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
