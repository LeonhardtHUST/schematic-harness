import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir, release } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { desktopDesign } from './desktop-design.mjs';

const save = (f, data) => writeFileSync(f, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
const read = (f) => readFileSync(f, 'utf8');
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const visibleDevelopment = '--allow-visible-development';
const desktopRequired = 'DSH requires --native on a private desktop or --wine on isolated Xvfb';

// Build the archived client twice in the disposable work directory. Do not
// test a replacement unless the unchanged source reproduces the shipped bytes.
async function editorComparison(root, archive, expected) {
  assert.equal(sha(archive), expected.archive);
  execFileSync('tar', [
    'xzf',
    archive,
    '-C',
    root,
    '--strip-components=1',
    'package/src',
    'package/package.json',
  ]);
  const { build } = await import('vite-plus');
  const client = join(root, 'editor-client.js');
  async function bundle() {
    const result = await build({
      root,
      configFile: false,
      logLevel: 'error',
      build: {
        write: false,
        target: 'es2022',
        lib: {
          entry: 'src/client/index.js',
          formats: ['iife'],
          name: '__dshElectronicSchematic',
          fileName: () => 'client.js',
        },
        rollupOptions: { external: ['react', 'react-dom', 'react/jsx-runtime'] },
      },
    });
    const { output } = Array.isArray(result) ? result[0] : result;
    assert.equal(output.length, 1);
    writeFileSync(client, output[0].code);
    return sha(client);
  }
  const baseline = await bundle();
  assert.equal(baseline, expected.client);
  const entry = join(root, 'src/client/editor/index.js');
  copyFileSync('packages/editor/index.js', entry);
  const candidate = await bundle();
  assert.notEqual(candidate, baseline);
  return { baseline, candidate, editor: sha(entry) };
}

async function drive() {
  const args = process.argv.slice(2);
  const development = args.at(-1) === visibleDevelopment;
  if (development) args.pop();
  const [destination, archive, mode, option, comparison] = args;
  const wine = mode === '--wine';
  const native = mode === '--native';
  assert.ok(development ? args.length <= 2 : native || wine, desktopRequired);
  assert.ok(native || args.length <= 3);
  const compareLayout = comparison === '--compare-layout';
  const compareEditor = comparison === '--compare-editor';
  assert.ok(
    args.length <= 4 ||
      (native &&
        (compareLayout || compareEditor) &&
        args.length === 5 &&
        process.env.SCHEMATIC_LEAN === ''),
    'Comparisons require a private desktop with Lean disabled',
  );
  const { width, kind, top, source, parts, paths } = desktopDesign(option);
  if (compareEditor) assert.ok(width > 2, 'Editor comparison needs a zoomable desktop fixture');
  const win = (p) => execFileSync('wslpath', ['-w', p], { encoding: 'utf8' }).trim();
  const {
    SCHEMATIC_WINDOWS_NODE: node,
    SCHEMATIC_WINDOWS_ELECTRON: exe,
    SCHEMATIC_DSH_RESOURCES: resources,
  } = process.env;
  if (process.env.SCHEMATIC_NATIVE_MODULES && !wine)
    assert.ok(native, 'Use --native with the private desktop fixture');
  if (native) assert.ok(process.env.SCHEMATIC_NATIVE_MODULES, 'Missing SCHEMATIC_NATIVE_MODULES');
  if (!development) assert.ok(archive, 'Supply a trusted local plugin archive');
  if (!wine) {
    assert.ok(node?.startsWith('/mnt/') && node.endsWith('/node.exe'));
    if (development) assert.ok(exe?.startsWith('/mnt/') && exe.endsWith('/electron.exe'));
    assert.ok(resources?.startsWith('/mnt/') && resources.endsWith('/resources'));
  }
  const { createService } = await import('../apps/server/index.js');
  const { createClient } = await import('../packages/client/index.js');
  const out = resolve(destination);
  mkdirSync(out);
  const archivePath = archive && realpathSync(archive);
  const bundle = archivePath
    ? null
    : {
        'package.json': read('plugins/dsh-design/plugin.json'),
        'cordis.patch.yml': read('plugins/dsh-design/cordis.patch.yml'),
        'index.js': read('plugins/dsh-design/index.js'),
        'client.js': read('plugins/dsh-design/client.js'),
        'api.js': read('packages/client/index.js') + read('packages/client/local-request.js'),
      };
  const spec = {
    kind,
    top,
    source,
    params: ['W=' + width],
    mode: 'packages',
  };
  const { server, pairing } = createService();
  const audits = [];
  const requests = [];
  let cancelled = 0;
  server.on('request', (req, res) => {
    if (req.url.endsWith('/design')) {
      const start = Date.now();
      res.once('close', () => {
        if (!res.writableFinished) cancelled++;
        const status = res.writableFinished ? res.statusCode : 'aborted';
        const elapsedMs = Date.now() - start;
        if (native && req.url.startsWith('/api/documents/')) requests.push({ status, elapsedMs });
        console.log('Design request', status, elapsedMs, 'ms');
      });
    }
  });
  server.listen(archivePath ? 47831 : 0, '127.0.0.1');
  await once(server, 'listening');
  let build;
  try {
    const port = server.address().port;
    const web = createClient('http://127.0.0.1:' + port);
    await web.pair(pairing);
    const { diagram, target, instances } = await web.mapDesign(spec);
    assert.equal(diagram.components.length, parts);
    assert.equal(instances?.length, paths);
    const project = { ir: diagram };
    const doc = await web.save({ title: top, project });
    const sibling = await web.mapDesign({ ...spec, params: ['W=1'] });
    const alt = await web.save({ title: top + '-1', project: { ir: sibling.diagram } });
    // A one-use invitation expires after two minutes. The Windows copy may
    // still be installing or restarting then, so wait for its two sessions.
    async function getInvites() {
      const issue = async ({ id }) => (await web.call('invite', { id })).code;
      return JSON.stringify(await Promise.all([doc, alt].map(issue)));
    }
    const code = native ? undefined : await getInvites();
    async function advance() {
      const saved = await web.save({
        id: doc.id,
        revision: doc.revision,
        title: top,
        project,
      });
      return saved.revision;
    }
    if (wine) {
      const { runRelease } = await import('./dsh-release.mjs');
      await runRelease({ source, code, out, tarball: archivePath, advance, verifyPanel });
      if (process.env.SCHEMATIC_LEAN === '') return;
    } else {
      if (native) {
        build = mkdtempSync(join(tmpdir(), 'dsh-guard-'));
        process.env.TMPDIR = build;
        execFileSync('x86_64-w64-mingw32-gcc', [
          '-std=c11',
          '-Wall',
          '-Wextra',
          '-Werror',
          '-municode',
          '-mwindows',
          'scripts/native-desktop.c',
          '-o',
          join(build, 'native.exe'),
          '-luser32',
        ]);
      }
      const launcher = native
        ? {
            helper: win(join(build, 'native.exe')),
            modules: win(realpathSync(process.env.SCHEMATIC_NATIVE_MODULES)),
            expected: JSON.parse(read('docs/evidence/hdl/dsh-release/desktop.json')),
            smoke: process.env.SCHEMATIC_LEAN === '',
            compareLayout,
            width,
            top,
            kind,
          }
        : { exe: win(exe) };
      if (compareEditor)
        launcher.editorComparison = await editorComparison(build, archivePath, launcher.expected);
      const child = spawn(
        node,
        [win(fileURLToPath(import.meta.url)), native ? '--native' : visibleDevelopment],
        {
          stdio: ['pipe', 'pipe', 'inherit'],
          windowsHide: true,
        },
      );
      const done = once(child, 'exit');
      child.stdin.write(
        JSON.stringify({
          source,
          port,
          code,
          bundle,
          archivePath: archivePath && win(archivePath),
          ...launcher,
          resources: win(resources),
          out: win(out),
          library: win(realpathSync('node_modules/playwright-core/index.mjs')),
        }) + '\n',
      );
      try {
        for await (const line of createInterface({ input: child.stdout })) {
          if (native && line === 'invite') {
            child.stdin.write((await getInvites()) + '\n');
          } else if (native && ['observe cancel', 'observe edit'].includes(line)) {
            const { observeCancellation } = await import('./desktop-proof-audit.mjs');
            const audit = await observeCancellation(build, () => child.stdin.write('active\n'));
            audits.push({ trigger: line.slice(8), ...audit });
            child.stdin.write('clean\n');
          } else if (line === 'advance') {
            child.stdin.end((await advance()) + '\n');
          } else console.log(line);
        }
      } catch (error) {
        child.stdin.end();
        await done;
        throw error;
      }
      assert.deepEqual(await done, [0, null]);
      if (native) {
        const preview = JSON.parse(read(join(out, 'preview.json')));
        assert.equal(
          preview.ir,
          createHash('sha256').update(JSON.stringify(diagram)).digest('hex'),
        );
        assert.equal(preview.parts, parts);
        if (compareLayout) {
          const { renderSchematic } = await import('../packages/render/index.js');
          const { svg } = renderSchematic(diagram, { backend: 'svg' });
          assert.equal(preview.svg, createHash('sha256').update(svg).digest('hex'));
        }
      }
      if (launcher.smoke) return;
    }
    if (archivePath) {
      if (native) {
        assert.deepEqual(
          audits.map((a) => a.trigger),
          ['cancel', 'edit'],
        );
        assert.deepEqual(
          requests.map((r) => r.status),
          [200, 'aborted', 'aborted', 200, 409],
        );
      }
      assert.equal(cancelled, native ? 2 : 1);
      const report = JSON.parse(read(join(out, 'desktop.json')));
      assert.equal(report.archive, sha(archivePath));
      save(join(out, 'cancellation.json'), {
        cancelled,
        ...(native && { audits, requests, jobsExited: true, temporaryCopyRemoved: true }),
      });
    }
    const record = JSON.parse(read(join(out, top + '.design.json')));
    assert.deepEqual(record.spec, spec);
    assert.deepEqual(record.diagram, diagram);
    const bound = { id: doc.id, revision: 1 };
    assert.deepEqual(record.binding.document, bound);
    const { checkDesignBinding } = await import('../packages/workbench/design.js');
    // The panels serialize option fields in different orders. Compare every
    // value above, then hash the exact submitted serialization.
    await checkDesignBinding(record, record.spec, diagram, bound, target, instances);
  } finally {
    server.closeAllConnections();
    server.close();
    if (build) rmSync(build, { recursive: true, force: true });
  }
}

async function handleDialogs(page) {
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
}

async function verifyPanel({
  panel,
  meta,
  name,
  source,
  code,
  getInvites = () => code,
  plugin,
  tarball,
  out,
  advance,
  download,
  workspaceNames = ['workspace'],
  onWorkspace,
  checkPreview,
  observe,
  smoke = false,
  width = 2,
  kind = 'composition',
  top = 'tower',
}) {
  await handleDialogs(panel);
  const sidebar = panel.getByText(/^(原理图工作台|Schematic workbench)$/).first();
  await sidebar.waitFor({ timeout: 60000 });
  for (const label of workspaceNames) {
    if (await panel.getByText(label, { exact: true }).first().isVisible()) continue;
    await panel.getByRole('button', { name: /^(添加工作区|Add workspace)$/i }).click();
    await panel.getByRole('dialog').getByText(label, { exact: true }).click();
    await panel.getByRole('button', { name: /^(打开|Open)$/ }).click();
    await panel.getByText(label, { exact: true }).first().waitFor();
    await onWorkspace?.(label);
  }
  await sidebar.click();
  const sessions = panel.locator(
    '.ses-page select[aria-label="会话"],.ses-page select[aria-label="Session"]',
  );
  await sessions.locator('option').nth(1).waitFor({ state: 'attached' });
  const sessionIds = await sessions
    .locator('option')
    .evaluateAll((rows) => rows.map((r) => r.value));
  assert.ok(new Set(sessionIds).size >= 2);
  console.log('Two isolated DSH sessions');
  const invites = JSON.parse(await getInvites());
  const action = (name) => panel.locator('[data-action="' + name + '"]');
  const field = (k) => panel.locator('[data-design-field="' + k + '"]');
  const status = (k) => panel.locator('[data-design-status="' + k + '"]');
  const proof = panel.locator('[data-design-proof]');
  const editedParameter = width === 3 ? 'W=4' : 'W=3';
  const connect = async (index, w) => {
    await sessions.selectOption(sessionIds[index]);
    assert.equal(await proof.count(), 0);
    await panel.locator('.ses-page input[type=password]').fill(invites[index]);
    await action('document_pair').click();
    await panel
      .getByText(top + (index ? '-1' : '') + ' r1', { exact: true })
      .first()
      .waitFor();
    await action('document_get').click();
    await panel.locator('[data-design] summary').click();
    await field('kind').selectOption(kind);
    await field('top').fill(top);
    await field('params').fill('W=' + w);
    await field('source').fill(source);
  };
  // Restrict replacement to the two test documents on this temporary panel.
  await panel.evaluate(() => {
    window.confirm = (message) =>
      message === '将用最新图稿替换当前 IR，继续吗？' ||
      message === 'Replace the current IR with the latest document?';
  });
  await connect(1, width);
  await action('design_start').click();
  await status('designMismatch').waitFor();
  await connect(0, width);
  await checkPreview?.();
  if (smoke) {
    console.log('Reopened both documents and rejected wrong parameters');
    return { sessions: sessionIds.length, rejectedWrongProject: true };
  }
  for (const trigger of observe ? ['cancel', 'edit'] : ['cancel']) {
    await action('design_start').click();
    await action('design_cancel').waitFor();
    if (observe) await observe('active', trigger);
    else await panel.waitForTimeout(1700);
    if (trigger === 'cancel') {
      await action('design_cancel').click();
      await status('designCancelled').waitFor();
    } else {
      await field('params').fill(editedParameter);
      await action('design_cancel').waitFor({ state: 'detached' });
      await field('params').fill('W=' + width);
    }
    if (observe) await observe('clean');
    else await panel.waitForTimeout(1500);
    assert.equal(await proof.count(), 0);
  }
  console.log('Mismatched document rejected and check cancelled');
  await action('design_start').click();
  await panel.waitForFunction(
    () => {
      const s = document.querySelector('[data-design-status]')?.dataset.designStatus;
      return s && s !== 'hdlBusy' && s !== 'designCancelled';
    },
    null,
    { timeout: 920000, polling: 500 },
  );
  assert.equal(
    await panel.locator('[data-design-status]').getAttribute('data-design-status'),
    'PROVED',
  );
  await proof.waitFor();

  await download(action('design_download'), proof);
  const record = JSON.parse(read(join(out, top + '.design.json')));
  assert.equal(record.format, 'hdl-design/3');
  await field('params').fill(editedParameter);
  await field('params').fill('W=' + width);
  assert.equal(await proof.count(), 0);

  assert.equal(await advance(), 2);
  await action('design_start').evaluate((button) => button.click());
  await status('hdlStale').waitFor();
  await sessions.selectOption(sessionIds[1]);
  await panel.locator('[data-design]').waitFor({ state: 'detached' });
  save(join(out, 'desktop.json'), {
    ...meta,
    plugin: name,
    pluginVersion: JSON.parse(read(join(plugin, 'package.json'))).version,
    installed: true,
    restarted: true,
    sessions: sessionIds.length,
    rejectedWrongProject: true,
    clearedOnChange: true,
    rejectedStaleRevision: true,
    targets: record.proofs.map((p) => p.goals.length),
    ...(observe && { parameter: record.spec.params[0], documentBinding: record.binding.options }),
    client: sha(join(plugin, 'dist', 'client.js')),
    archive: sha(tarball),
  });
  console.log('Verified native plugin and stale r1 rejection');
}

async function test() {
  // Hiding after _electron.launch cannot suppress an initial welcome window.
  // Require an explicit mode on the Windows side as well as in the WSL driver.
  const native = process.argv[2] === '--native';
  assert.ok(
    process.argv.length === 3 && (native || process.argv[2] === visibleDevelopment),
    desktopRequired,
  );
  const stdin = createInterface({ input: process.stdin });
  const lines = stdin[Symbol.asyncIterator]();
  const job = JSON.parse((await lines.next()).value);
  assert.equal(Boolean(job.helper), native, 'Private desktop helper does not match the mode');
  if (native) {
    try {
      const { runNative } = await import('./dsh-native.mjs');
      return await runNative({
        ...job,
        verifyPanel,
        async getInvites() {
          console.log('invite');
          return (await lines.next()).value;
        },
        async observe(state, trigger) {
          if (state === 'active') console.log('observe ' + trigger);
          assert.equal((await lines.next()).value, state);
        },
        async advance() {
          console.log('advance');
          return Number((await lines.next()).value);
        },
      });
    } finally {
      stdin.close();
      process.stdin.destroy();
    }
  }
  const { source, port, code, bundle, archivePath, exe, resources, out, library } = job;
  const { _electron } = await import(pathToFileURL(library));
  const root = mkdtempSync(join(tmpdir(), 'dsh-hdl-'));
  const home = join(root, 'home'),
    data = join(root, 'desktop'),
    workspace = join(root, 'workspace');
  const profile = join(home, 'profiles', 'desktop');
  const name = archivePath ? 'dsh-electronic-schematic' : JSON.parse(bundle['package.json']).name;
  const plugin = join(profile, 'node_modules', name);
  const archive = join(resources, 'app.asar');
  let app;
  try {
    for (const dir of [data, workspace, join(root, 'roaming'), join(root, 'local')])
      mkdirSync(dir, { recursive: true });
    if (bundle) {
      mkdirSync(plugin, { recursive: true });
      for (const [file, text] of Object.entries(bundle))
        writeFileSync(join(plugin, file), text, { flag: 'wx' });
      save(join(profile, 'package.json'), {
        name: 'dsh-profile-desktop',
        private: true,
        dependencies: { [name]: '0.1.0' },
        dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', name] } },
      });
    }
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
      // Exercise DSH's in-app folder browser instead of the Win32 picker.
      ...(archivePath && { SSH_TTY: 'isolated-test' }),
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
      ...(bundle && { SCHEMATIC_FIXTURE_PORT: String(port), SCHEMATIC_FIXTURE_INVITE: code }),
      HTTP_PROXY: 'http://127.0.0.1:1',
      HTTPS_PROXY: 'http://127.0.0.1:1',
      NO_PROXY: '127.0.0.1,localhost',
    });
    async function open(first) {
      app = await _electron.launch({
        executablePath: exe,
        env,
        cwd: workspace,
        args: [
          '--user-data-dir=' + data,
          '--no-proxy-server',
          '--disable-background-timer-throttling',
          '--disable-renderer-backgrounding',
          '--disable-backgrounding-occluded-windows',
          '--disable-background-networking',
          '--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE localhost,EXCLUDE 127.0.0.1',
          '--force-device-scale-factor=1',
          archive,
        ],
        timeout: 85000,
      });
      // Only this isolated test instance. DSH may open a second welcome window on restart.
      await app.evaluate(({ app, BrowserWindow }) => {
        function background(win) {
          win.webContents.setBackgroundThrottling(false);
          win.on('show', () => win.hide());
          win.hide();
        }
        app.on('browser-window-created', (_event, win) => background(win));
        BrowserWindow.getAllWindows().forEach(background);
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
      const page = await app.firstWindow({ timeout: 65000 });
      // DSH creates the workspace first and opens a separate welcome window on top.
      if (first) {
        const welcome =
          app.windows().find((p) => p !== page) ??
          (await app.waitForEvent('window', { timeout: 50000 }));
        await welcome.locator('#api-key').click({ timeout: 18000 });
        await welcome.locator('#skip-key').click({ timeout: 5000 });
        console.log('Skipped sign-in');
      }
      if (!archivePath || first) await handleDialogs(page);
      return { page, meta };
    }
    const close = async () => {
      const done = app.waitForEvent('close', { timeout: 20000 });
      await app.evaluate(({ app }) => app.quit()).catch(() => {});
      await done;
      app = undefined;
      await delay(750);
    };
    if (archivePath) {
      const { page } = await open(true);
      await page.waitForTimeout(3500);
      assert.ok(read(join(profile, 'package.json')).includes('dsh-base'));
      await close();
      const tarball = join(root, name + '.tgz');
      copyFileSync(archivePath, tarball);
      const cli = join(
        archive,
        'dsh',
        'node_modules',
        '@deepseek-ai',
        'dsh-desktop-host',
        'lib',
        'cli.js',
      );
      const bin = join(resources, '..', 'DeepSeek Harness.exe');
      const installer = {
        ...env,
        ELECTRON_RUN_AS_NODE: '1',
        npm_config_registry: 'https://registry.npmjs.org',
      };
      delete installer.HTTP_PROXY;
      delete installer.HTTPS_PROXY;
      execFileSync(
        bin,
        [
          '--expose-internals',
          cli,
          'plugin',
          '--profile',
          'desktop',
          'add',
          tarball,
          '--ignore-scripts',
        ],
        { cwd: root, env: installer, timeout: 160000, stdio: ['ignore', 'inherit', 'inherit'] },
      );
      assert.ok(JSON.parse(read(join(profile, 'package.json'))).dependencies[name]);
      console.log('Installed', name, JSON.parse(read(join(plugin, 'package.json'))).version);
      const { page: panel, meta } = await open(false);
      try {
        await verifyPanel({
          panel,
          meta,
          name,
          source,
          code,
          plugin,
          tarball,
          out,
          async advance() {
            console.log('advance');
            return Number((await lines.next()).value);
          },
          async download(button, proof) {
            // Set the save path on this window's session, before the click. Never
            // bring up a system save dialog or use the user's Downloads directory.
            const win = await app.browserWindow(panel);
            const file = join(root, 'tower.design.json');
            await win.evaluate((win, file) => {
              win.webContents.session.once('will-download', (_event, item) => {
                item.setSavePath(file);
                item.once('done', (_event, state) => {
                  win.downloadedDesign = state;
                });
              });
            }, file);
            await button.evaluate((button) => button.click());
            for (let i = 0; i < 150 && !(await win.evaluate((w) => w.downloadedDesign)); i++)
              await delay(100);
            assert.equal(await win.evaluate((w) => w.downloadedDesign), 'completed');
            copyFileSync(file, join(out, 'tower.design.json'));
            console.log('Downloaded native certificate');
            await proof.evaluate((el) => el.scrollIntoView({ block: 'end' }));
            // After a cold proof Chromium may drop the first frame of a hidden
            // window. Request a repaint and capture again without showing it.
            const capture = (timeout) =>
              panel.screenshot({ path: join(out, 'panel.png'), timeout });
            await capture(5000).catch(async (error) => {
              if (error.name !== 'TimeoutError') throw error;
              await win.evaluate((w) => w.webContents.invalidate());
              await capture(30000);
            });
            console.log('Captured native panel');
          },
        });
      } catch (error) {
        console.log('Desktop state', (await panel.locator('body').innerText()).slice(0, 590));
        await panel.screenshot({ path: join(out, 'diagnostic.png') }).catch(() => {});
        throw error;
      } finally {
        await close();
      }
      return;
    }
    const { page, meta } = await open(true);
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
    assert.equal(record.format, 'hdl-design/3');
    assert.deepEqual(
      record.proofs.map((p) => p.suite),
      ['nested', 'sequential-diagram', 'temporal-json', 'artifact-json'],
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
    if (app) await app.close().catch(() => {});
    await delay(2100);
    rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
  }
}
if (process.platform === 'win32') await test();
else await drive();
