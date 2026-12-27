import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, release } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';

const save = (f, data) => writeFileSync(f, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
const read = (f) => readFileSync(f, 'utf8');

async function drive() {
  const { createService } = await import('../apps/server/index.js');
  const { createClient } = await import('../packages/client/index.js');
  const win = (p) => execFileSync('wslpath', ['-w', p], { encoding: 'utf8' }).trim();
  const {
    SCHEMATIC_WINDOWS_NODE: node,
    SCHEMATIC_WINDOWS_ELECTRON: exe,
    SCHEMATIC_DSH_RESOURCES: resources,
  } = process.env;
  assert.ok(node?.startsWith('/mnt/') && node.endsWith('/node.exe'));
  assert.ok(exe?.startsWith('/mnt/') && exe.endsWith('/electron.exe'));
  assert.ok(resources?.startsWith('/mnt/') && resources.endsWith('/resources'));
  const out = resolve(process.argv[2]);
  mkdirSync(out);
  const bundle = {
    'package.json': read('plugins/dsh-design/plugin.json'),
    'cordis.patch.yml': read('plugins/dsh-design/cordis.patch.yml'),
    'index.js': read('plugins/dsh-design/index.js'),
    'client.js': read('plugins/dsh-design/client.js'),
    'api.js': read('packages/client/index.js'),
  };
  const source = read('docs/evidence/hdl/nested/tower.sv');
  const spec = { kind: 'composition', top: 'tower', source, params: ['W=2'], mode: 'packages' };
  const { server, pairing } = createService();
  server.on('request', (req, res) => {
    if (req.url.endsWith('/design')) {
      const start = Date.now();
      res.on('close', () =>
        console.log(
          'Design request',
          res.writableFinished ? res.statusCode : 'aborted',
          Date.now() - start,
          'ms',
        ),
      );
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const port = server.address().port;
    const web = createClient('http://127.0.0.1:' + port);
    await web.pair(pairing);
    const { diagram, target, instances } = await web.mapDesign(spec);
    const project = { ir: diagram };
    const doc = await web.save({ title: 'tower', project });
    const sibling = await web.mapDesign({ ...spec, params: ['W=1'] });
    const alt = await web.save({ title: 'tower-1', project: { ir: sibling.diagram } });
    const code = JSON.stringify(
      await Promise.all([doc, alt].map(async ({ id }) => (await web.call('invite', { id })).code)),
    );
    const child = spawn(node, [win(fileURLToPath(import.meta.url))], {
      stdio: ['pipe', 'pipe', 'inherit'],
    });
    const done = once(child, 'exit');
    child.stdin.write(
      JSON.stringify({
        source,
        port,
        code,
        bundle,
        exe: win(exe),
        resources: win(resources),
        out: win(out),
        library: win(realpathSync('node_modules/playwright-core/index.mjs')),
      }) + '\n',
    );
    for await (const line of createInterface({ input: child.stdout })) {
      if (line === 'advance') {
        const saved = await web.save({
          id: doc.id,
          revision: doc.revision,
          title: 'tower',
          project,
        });
        child.stdin.end(saved.revision + '\n');
      } else console.log(line);
    }
    assert.deepEqual(await done, [0, null]);
    const record = JSON.parse(read(join(out, 'tower.design.json')));
    assert.deepEqual(record.spec, spec);
    assert.deepEqual(record.diagram, diagram);
    const bound = { id: doc.id, revision: 1 };
    assert.deepEqual(record.binding.document, bound);
    const { checkDesignBinding } = await import('../packages/workbench/design.js');
    await checkDesignBinding(record, spec, diagram, bound, target, instances);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

async function test() {
  const stdin = createInterface({ input: process.stdin });
  const lines = stdin[Symbol.asyncIterator]();
  const { source, port, code, bundle, exe, resources, out, library } = JSON.parse(
    (await lines.next()).value,
  );
  const { _electron } = await import(pathToFileURL(library));
  const root = mkdtempSync(join(tmpdir(), 'dsh-hdl-'));
  const home = join(root, 'home'),
    data = join(root, 'desktop'),
    workspace = join(root, 'workspace');
  const profile = join(home, 'profiles', 'desktop');
  const name = JSON.parse(bundle['package.json']).name;
  const plugin = join(profile, 'node_modules', name);
  const archive = join(resources, 'app.asar');
  let app;
  try {
    for (const dir of [data, workspace, plugin, join(root, 'roaming'), join(root, 'local')])
      mkdirSync(dir, { recursive: true });
    for (const [file, text] of Object.entries(bundle))
      writeFileSync(join(plugin, file), text, { flag: 'wx' });
    save(join(profile, 'package.json'), {
      name: 'dsh-profile-desktop',
      private: true,
      dependencies: { [name]: '0.1.0' },
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', name] } },
    });
    const env = {};
    for (const k of [
      'SystemRoot',
      'WINDIR',
      'COMSPEC',
      'PATHEXT',
      'Path',
      'PROCESSOR_ARCHITECTURE',
      'NUMBER_OF_PROCESSORS',
    ])
      if (process.env[k]) env[k] = process.env[k];
    Object.assign(env, {
      HOME: root,
      USERPROFILE: root,
      APPDATA: join(root, 'roaming'),
      LOCALAPPDATA: join(root, 'local'),
      TEMP: root,
      TMP: root,
      DSH_HOME: home,
      DSH_TELEMETRY_DISABLED: '1',
      DSH_DESKTOP_OPEN_DEVTOOLS: '0',
      DSH_DESKTOP_DSH_DIR: join(archive, 'dsh'),
      DSH_DESKTOP_PRIMARY_RUNTIME_DIR: join(resources, 'runtime', 'primary-runtime'),
      DSH_DESKTOP_PNPM_ENTRY: join(
        resources,
        'runtime',
        'primary-runtime',
        'dependencies',
        'pnpm',
        'bin',
        'pnpm.mjs',
      ),
      SCHEMATIC_FIXTURE_PORT: String(port),
      SCHEMATIC_FIXTURE_INVITE: code,
      HTTP_PROXY: 'http://127.0.0.1:1',
      HTTPS_PROXY: 'http://127.0.0.1:1',
      NO_PROXY: '127.0.0.1,localhost',
    });
    app = await _electron.launch({
      executablePath: exe,
      env,
      cwd: workspace,
      args: [
        '--user-data-dir=' + data,
        '--no-proxy-server',
        '--disable-background-networking',
        '--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE localhost,EXCLUDE 127.0.0.1',
        '--force-device-scale-factor=1',
        archive,
      ],
      timeout: 45000,
    });
    const meta = await app.evaluate(
      ({ app }, data) => ({
        version: app.getVersion(),
        electron: process.versions.electron,
        isolated: app.getPath('userData') === data,
        development: !app.isPackaged,
      }),
      data,
    );
    console.log('Desktop', JSON.stringify(meta));
    assert.ok(meta.isolated && meta.development);
    const page = await app.firstWindow({ timeout: 35000 });
    // DSH creates the workspace first and opens a separate welcome window on top.
    const welcome =
      app.windows().find((p) => p !== page) ??
      (await app.waitForEvent('window', { timeout: 30000 }));
    await welcome.locator('#api-key').click({ timeout: 18000 });
    await welcome.locator('#skip-key').click({ timeout: 5000 });
    console.log('Skipped sign-in');
    page.setDefaultTimeout(20000);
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
    await page.getByText('HDL Verification', { exact: true }).first().click();
    console.log('Opened native DSH panel');
    await page.locator('#dsh-hdl input').fill(workspace);
    const submit = page.locator('#hdl-submit');
    const status = page.locator('#hdl-status');
    await submit.click();
    const finished = async (timeout) => {
      await page.locator('#hdl-submit:enabled').waitFor({ timeout });
      return status.textContent();
    };
    await status.filter({ hasNotText: '正在连接' }).waitFor();
    assert.equal(await status.textContent(), '工程 r1');
    console.log('Connected r1');
    await page.fill('#hdl-source', source);
    await submit.click();
    assert.match(await finished(900000), /^PROVED/);
    const proof = page.locator('#hdl-proof');
    const record = JSON.parse(await proof.textContent());
    assert.equal(record.format, 'hdl-design/2');
    assert.deepEqual(
      record.proofs.map((p) => p.suite),
      ['nested', 'sequential-diagram', 'temporal-json'],
    );
    for (const p of record.proofs) assert.deepEqual(p.axioms, []);
    save(join(out, 'tower.design.json'), record);
    await page.locator('#dsh-hdl').screenshot({ path: join(out, 'panel.png') });
    await page.selectOption('#hdl-project', '1');
    assert.equal(await proof.count(), 0);
    await submit.click();
    assert.equal(await finished(30000), 'CHECK_FAILED');
    await page.selectOption('#hdl-project', '0');
    assert.equal(await proof.count(), 0);
    await page.selectOption('#hdl-param', 'W=3');
    assert.equal(await proof.count(), 0);
    await page.selectOption('#hdl-param', 'W=2');
    assert.equal(await proof.count(), 0);
    console.log('advance');
    assert.equal((await lines.next()).value, '2');
    await submit.click();
    assert.equal(await finished(30000), 'REVISION_CONFLICT');
    assert.equal(await proof.count(), 0);
    save(join(out, 'desktop.json'), {
      ...meta,
      node: process.version,
      windows: release(),
      targets: record.proofs.map((p) => p.goals.length),
      rejectedWrongProject: true,
      clearedOnChange: true,
      rejectedStaleRevision: true,
    });
  } finally {
    stdin.close();
    process.stdin.destroy();
    if (app) await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
    await delay(600);
    rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
  }
}
if (process.platform === 'win32') await test();
else await drive();
