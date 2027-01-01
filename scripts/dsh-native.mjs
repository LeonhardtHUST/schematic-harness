import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir, release } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { checkLocator, showPackage, zoomReference } from './desktop-design.mjs';

const read = (path) => readFileSync(path, 'utf8');
const sha = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');

export async function runNative({
  source,
  getInvites,
  archivePath,
  resources,
  helper,
  modules,
  out,
  expected,
  library,
  smoke,
  compareLayout,
  editorComparison,
  verifyPanel,
  observe,
  width,
  top,
  kind,
  advance,
}) {
  assert.equal(process.platform, 'win32');
  assert.ok(!compareLayout || smoke);
  assert.ok(!editorComparison || (smoke && !compareLayout));
  const { chromium } = await import(pathToFileURL(library));
  const root = mkdtempSync(join(tmpdir(), 'dsh-native-'));
  const bin = join(root, 'bin');
  const exe = join(bin, 'DeepSeek Harness.exe');
  const local = join(bin, 'resources');
  const guard = join(root, 'native.exe');
  const data = join(root, 'desktop');
  const home = join(root, 'home');
  const profile = join(home, 'profiles', 'desktop');
  const name = 'dsh-electronic-schematic';
  const plugin = join(profile, 'node_modules', name);
  const tarball = join(root, 'plugin.tgz');
  const downloads = join(root, 'downloads');
  const workspaceNames = ['fixture-a', 'fixture-b'];
  const proxy = 'http://127.0.0.1:1';
  const env = {
    SystemRoot: process.env.SystemRoot,
    WINDIR: process.env.WINDIR,
    COMSPEC: process.env.COMSPEC,
    Path: join(process.env.SystemRoot, 'System32'),
    PATHEXT: process.env.PATHEXT,
    APPDATA: join(root, 'roaming'),
    LOCALAPPDATA: join(root, 'local'),
    USERPROFILE: root,
    HOME: root,
    DSH_HOME: home,
    TEMP: root,
    TMP: root,
    DSH_TELEMETRY_DISABLED: '1',
    DSH_DESKTOP_OPEN_DEVTOOLS: '0',
    SSH_TTY: 'isolated-test',
    HTTP_PROXY: proxy,
    HTTPS_PROXY: proxy,
    NO_PROXY: '127.0.0.1,localhost',
    NODE_USE_ENV_PROXY: '1',
    npm_config_offline: 'true',
  };
  const options = { windowsHide: true, cwd: root, env };
  const marker = join(data, 'fixture.json');
  const devtools = join(data, 'DevToolsActivePort');
  let child, done, browser, result;
  async function stop() {
    if (browser) await browser.close().catch(() => {});
    browser = undefined;
    if (child) {
      child.stdin.end();
      const result = await done;
      child = undefined;
      const failure = join(data, 'install-error.txt');
      if (existsSync(failure)) throw Error('DSH offline CLI failed: ' + read(failure));
      assert.deepEqual(result, [0, null], 'Private desktop job did not exit cleanly');
    }
  }
  async function open() {
    for (const file of [marker, devtools]) rmSync(file, { force: true });
    child = spawn(
      guard,
      [
        exe,
        '--user-data-dir=' + data,
        '--disable-gpu',
        '--disable-background-networking',
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows',
        '--remote-debugging-port=0',
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
        '--proxy-server=' + proxy,
        '--force-device-scale-factor=1',
      ],
      { ...options, cwd: bin, stdio: ['pipe', 'pipe', 'ignore'] },
    );
    done = once(child, 'exit');
    let ready = '';
    child.stdout.on('data', (s) => (ready += s));
    for (let i = 0; i < 220; ++i) {
      if (child.exitCode !== null) throw Error('Private desktop stopped: ' + child.exitCode);
      if (!browser && ready === 'ready\n' && existsSync(marker) && existsSync(devtools)) {
        const port = Number(read(devtools).split('\n')[0]);
        assert.ok(port > 0 && port <= 65535);
        browser = await chromium.connectOverCDP('http://127.0.0.1:' + port);
        console.log('Verified DSH window on non-input desktop');
      }
      if (browser) {
        const pages = browser.contexts()[0].pages();
        const welcome = pages.find((p) => p.url().startsWith('file:'));
        if (welcome && (await welcome.locator('#api-key').isVisible())) {
          await welcome.locator('#api-key').click({ timeout: 10000 });
          await welcome.locator('#skip-key').click({ timeout: 10000 });
        }
        const panel = pages.find((p) => p.url().startsWith('dsh-app:'));
        if (
          panel &&
          (await panel.getByRole('button', { name: /^(添加工作区|Add workspace)$/i }).isVisible())
        )
          return panel;
      }
      await delay(500);
    }
    throw Error(
      'No private workspace ' + JSON.stringify([ready, existsSync(marker), existsSync(devtools)]),
    );
  }
  try {
    for (const directory of [
      env.APPDATA,
      env.LOCALAPPDATA,
      downloads,
      data,
      ...workspaceNames.map((s) => join(root, s)),
    ])
      mkdirSync(directory);
    copyFileSync(helper, guard);
    execFileSync(guard, ['--probe'], options);
    const preflight = JSON.parse(
      read(new URL('../docs/evidence/hdl/dsh-native/preflight.json', import.meta.url)),
    );
    assert.equal(sha(join(resources, 'app-update.yml')), preflight.hashes.update);
    const copied = spawnSync(
      join(env.Path, 'robocopy.exe'),
      [
        join(resources, '..'),
        bin,
        '/E',
        '/MT:8',
        '/R:0',
        '/W:0',
        '/XJ',
        '/XF',
        'app-update.yml',
        'elevate.exe',
        'Uninstall DeepSeek Harness.exe',
      ],
      { ...options, stdio: 'ignore' },
    );
    assert.equal(copied.status, 1, 'Failed to copy release');
    assert.ok(!existsSync(join(local, 'app-update.yml')));
    assert.ok(!existsSync(join(local, 'elevate.exe')));
    assert.ok(!existsSync(join(bin, 'Uninstall DeepSeek Harness.exe')));
    const releaseDir = join(local, 'release');
    mkdirSync(releaseDir);
    for (const file of ['app.asar', 'app.asar.unpacked'])
      renameSync(join(local, file), join(releaseDir, file));
    // The desktop CLI locates its bundled pnpm relative to app.asar.
    symlinkSync(join(local, 'runtime'), join(releaseDir, 'runtime'), 'junction');
    const asar = join(releaseDir, 'app.asar');
    const hashes = { exe: sha(exe), asar: sha(asar) };
    assert.equal(hashes.exe, expected.exe);
    assert.equal(hashes.asar, expected.asar);
    mkdirSync(join(local, 'app'));
    writeFileSync(
      join(local, 'app', 'package.json'),
      JSON.stringify({
        name: 'dsh-native-fixture',
        main: 'start.mjs',
        version: expected.version,
      }),
    );
    copyFileSync(
      new URL('./dsh-native-entry.mjs', import.meta.url),
      join(local, 'app', 'start.mjs'),
    );

    copyFileSync(archivePath, tarball);
    assert.equal(sha(tarball), expected.archive);
    copyFileSync(modules, join(root, 'modules.tgz'));
    const dependencies = join(root, 'deps');
    mkdirSync(dependencies);
    mkdirSync(profile, { recursive: true });
    const tar = join(env.Path, 'tar.exe');
    execFileSync(tar, ['xzf', join(root, 'modules.tgz'), '-C', dependencies], options);
    writeFileSync(
      join(profile, 'pnpm-workspace.yaml'),
      [
        'offline: true',
        'ignoreScripts: true',
        'registry: http://127.0.0.1:1/',
        'overrides:',
        '  ajv: link:../../../deps/node_modules/ajv',
        '  yaml: link:../../../deps/node_modules/yaml',
      ].join('\n') + '\n',
    );
    writeFileSync(
      join(profile, 'package.json'),
      JSON.stringify({
        name: 'dsh-profile-desktop',
        private: true,
        dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } },
      }),
    );
    assert.ok(!existsSync(plugin));
    console.log('Ready to start verified Windows copy');
    const first = await open();
    const installation = read(join(data, 'installed'));
    assert.equal(installation, 'offline-cli');
    const installed = JSON.parse(read(join(profile, 'package.json')));
    assert.ok(installed.dsh.profile.bundles.includes(name));
    assert.match(installed.dependencies[name], /^file:/);
    const lock = read(join(profile, 'pnpm-lock.yaml'));
    const integrity = createHash('sha512').update(readFileSync(tarball)).digest('base64');
    assert.ok(lock.includes('sha512-' + integrity), 'Installed plugin tarball differs');
    for (const dependency of ['ajv', 'yaml'])
      assert.ok(lock.includes('link:../../../deps/node_modules/' + dependency));
    assert.equal(sha(join(plugin, 'dist', 'client.js')), expected.client);
    await first
      .getByText(/^(原理图工作台|Schematic workbench)$/)
      .first()
      .waitFor();
    const previous = read(marker);
    const pid = child.pid;
    await stop();
    if (editorComparison) {
      const dist = realpathSync(join(plugin, 'dist'));
      assert.ok(dist.startsWith(realpathSync(root) + '\\'));
      const target = join(dist, 'client.js');
      assert.equal(editorComparison.baseline, expected.client);
      writeFileSync(target + '.new', readFileSync(join(dirname(helper), 'editor-client.js')), {
        flag: 'wx',
      });
      assert.equal(sha(target + '.new'), editorComparison.candidate);
      renameSync(target + '.new', target);
      writeFileSync(
        join(out, 'client.json'),
        JSON.stringify({ base: expected.archive, ...editorComparison }, null, 2) + '\n',
        { flag: 'wx' },
      );
    }
    if (compareLayout) {
      // Compare the installed renderer with this checkout in a disposable
      // profile. Replacing directory entries avoids writing through pnpm links.
      const editor = realpathSync(join(plugin, 'src', 'client', 'editor'));
      assert.ok(editor.startsWith(realpathSync(root) + '\\'));
      const files = {};
      for (const file of ['branches.js', 'draw.js', 'labels.js', 'model.js']) {
        const target = join(editor, file);
        const source = new URL('../packages/editor/' + file, import.meta.url);
        writeFileSync(target + '.new', readFileSync(source), { flag: 'wx' });
        renameSync(target + '.new', target);
        files[file] = sha(target);
      }
      writeFileSync(
        join(out, 'renderer.json'),
        JSON.stringify(
          {
            base: expected.archive,
            client: sha(join(plugin, 'dist', 'client.js')),
            files,
          },
          null,
          2,
        ) + '\n',
        { flag: 'wx' },
      );
    }
    const panel = await open();
    assert.notEqual(child.pid, pid);
    assert.equal(read(marker), previous);
    const meta = {
      ...JSON.parse(previous),
      ...hashes,
      windows: release(),
      node: process.version,
      privateDesktop: true,
      installation,
    };
    assert.ok(meta.isolated && !meta.development && meta.protocolIntercepted === 'dsh');
    const cdp = await browser.newBrowserCDPSession();
    await cdp.send('Browser.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: downloads,
      eventsEnabled: true,
    });
    async function downloaded(button, suffix) {
      const { promise, resolve } = Promise.withResolvers();
      const progress = ({ state }) => {
        if (state !== 'inProgress') resolve(state);
      };
      cdp.on('Browser.downloadProgress', progress);
      try {
        await button.evaluate((el) => el.click());
        assert.equal(
          await Promise.race([promise, delay(30000, null, { ref: false })]),
          'completed',
        );
      } finally {
        cdp.off('Browser.downloadProgress', progress);
      }
      const files = readdirSync(downloads).filter((s) => s.endsWith(suffix));
      assert.equal(files.length, 1);
      return readFileSync(join(downloads, files[0]));
    }
    result = await verifyPanel({
      panel,
      meta,
      name,
      source,
      getInvites,
      plugin,
      tarball,
      out,
      advance,
      workspaceNames,
      smoke,
      observe,
      width,
      top,
      kind,
      async checkPreview() {
        const editor = panel.locator('section[aria-labelledby="ses-editor-title"] textarea');
        await editor.waitFor();
        const ir = JSON.parse(await editor.inputValue());
        await panel.locator('[data-action="render"]').click();
        const image = panel.locator('img.ses-preview');
        await image.waitFor({ timeout: 60000 });
        const bytes = await downloaded(panel.locator('[data-download="preview"]'), '.svg');
        writeFileSync(join(out, 'preview.svg'), bytes, { flag: 'wx' });
        const view = await image.evaluate(async (img, file) => {
          await img.decode();
          const svg = decodeURIComponent(img.src.slice(img.src.indexOf(',') + 1));
          if (svg !== file) throw Error('DSH preview and downloaded SVG differ');
          const root = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement;
          if (root.localName !== 'svg') throw Error('Expected the DSH SVG preview');
          const texts = [...root.querySelectorAll('text')].map((n) => n.textContent);
          return {
            parts: [...root.querySelectorAll('[data-component]')].map((n) =>
              n.getAttribute('data-component'),
            ),
            labels: texts.filter((s) => /^U\d+$/.test(s)),
            texts: texts.length,
            width: img.clientWidth,
            height: img.clientHeight,
          };
        }, bytes.toString());
        const ids = ir.components.map((c) => c.id).sort();
        assert.deepEqual(view.parts.sort(), ids);
        assert.deepEqual(view.labels.sort(), ids);
        assert.ok(view.width > 0 && view.height > 0);
        const preview = {
          ir: createHash('sha256').update(JSON.stringify(ir)).digest('hex'),
          svg: createHash('sha256').update(bytes).digest('hex'),
          parts: ids.length,
          texts: view.texts,
          size: [view.width, view.height],
        };
        if (width > 2) {
          await panel.locator('[data-action="edit_canvas"]').click();
          const dialog = panel.locator('.ses-page dialog[open]');
          const canvas = dialog.locator('svg[aria-label="原理图画布"]');
          const ref = canvas.locator('[data-label="ref"][data-index="0"]');
          preview.labelHeightPx = await zoomReference(panel, canvas, ref);
          await ref.click();
          preview.selectedView = await showPackage(dialog, canvas);
          await canvas.screenshot({ path: join(out, 'zoomed.png') });
          if (editorComparison)
            preview.locator = await checkLocator(dialog, canvas, ids.length, () =>
              dialog.screenshot({ path: join(out, 'located.png') }),
            );
          await dialog.locator(':scope > button').last().click();
          await dialog.waitFor({ state: 'hidden' });
          assert.deepEqual(JSON.parse(await editor.inputValue()), ir);
        }
        writeFileSync(join(out, 'preview.json'), JSON.stringify(preview, null, 2) + '\n', {
          flag: 'wx',
        });
        console.log(
          'Matched DSH editor IR, visible preview and downloaded SVG',
          ids.length,
          view.texts,
        );
      },
      async onWorkspace(label) {
        // The sidebar label appears before the host creates its session.
        // Opening the next workspace immediately can discard the first one.
        const sessions = join(home, 'sessions');
        for (let i = 0; i < 200; i++) {
          const ready =
            existsSync(sessions) &&
            readdirSync(sessions).some(
              (folder) =>
                folder.endsWith('-' + label + '--') &&
                readdirSync(join(sessions, folder)).some((s) => s.startsWith('session-')),
            );
          if (ready) return;
          await delay(100);
        }
        throw Error('No DSH session for ' + label);
      },
      async download(button) {
        // Export only the file bytes, without Windows Zone.Identifier streams.
        writeFileSync(join(out, top + '.design.json'), await downloaded(button, '.design.json'), {
          flag: 'wx',
        });
      },
    });
  } finally {
    try {
      await stop();
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 12, retryDelay: 200 });
    }
    console.log('Private desktop jobs exited and temporary copy removed');
  }
  assert.ok(!existsSync(root));
  if (smoke) {
    writeFileSync(
      join(out, 'smoke.json'),
      JSON.stringify(
        {
          ...result,
          installation: 'offline-cli',
          ...(compareLayout && { renderer: 'workspace-copy' }),
          ...(editorComparison && { editor: 'workspace-copy' }),
          parameter: 'W=' + width,
          privateDesktop: true,
          restarted: true,
          jobsExited: true,
          temporaryCopyRemoved: true,
          leanEnabled: false,
        },
        null,
        2,
      ) + '\n',
      { flag: 'wx' },
    );
  }
}
