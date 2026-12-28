import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir, release } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const read = (path) => readFileSync(path, 'utf8');
const sha = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');

export async function runNative({
  source,
  code,
  archivePath,
  resources,
  helper,
  modules,
  out,
  expected,
  library,
  smoke,
  verifyPanel,
  advance,
}) {
  assert.equal(process.platform, 'win32');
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
    const releaseDir = join(local, 'release');
    mkdirSync(releaseDir);
    for (const file of ['app.asar', 'app.asar.unpacked'])
      renameSync(join(local, file), join(releaseDir, file));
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
    mkdirSync(plugin, { recursive: true });
    const tar = join(env.Path, 'tar.exe');
    execFileSync(tar, ['xzf', tarball, '--strip-components=1', '-C', plugin], options);
    execFileSync(tar, ['xzf', join(root, 'modules.tgz'), '-C', plugin], options);
    writeFileSync(
      join(profile, 'package.json'),
      JSON.stringify({
        name: 'dsh-profile-desktop',
        private: true,
        dependencies: { [name]: JSON.parse(read(join(plugin, 'package.json'))).version },
        dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', name] } },
      }),
    );
    console.log('Ready to start verified Windows copy');
    const first = await open();
    await first
      .getByText(/^(原理图工作台|Schematic workbench)$/)
      .first()
      .waitFor();
    const previous = read(marker);
    const pid = child.pid;
    await stop();
    const panel = await open();
    assert.notEqual(child.pid, pid);
    assert.equal(read(marker), previous);
    const meta = {
      ...JSON.parse(previous),
      ...hashes,
      windows: release(),
      node: process.version,
      privateDesktop: true,
      installation: 'offline-profile',
    };
    assert.ok(meta.isolated && !meta.development && meta.protocolIntercepted === 'dsh');
    const cdp = await browser.newBrowserCDPSession();
    await cdp.send('Browser.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: downloads,
      eventsEnabled: true,
    });
    result = await verifyPanel({
      panel,
      meta,
      name,
      source,
      code,
      plugin,
      tarball,
      out,
      advance,
      workspaceNames,
      smoke,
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
        const saved = new Promise((resolve) =>
          cdp.on('Browser.downloadProgress', ({ state }) => {
            if (state !== 'inProgress') resolve(state);
          }),
        );
        await button.evaluate((el) => el.click());
        assert.equal(await Promise.race([saved, delay(30000, null, { ref: false })]), 'completed');
        const files = readdirSync(downloads).filter((s) => s.endsWith('.design.json'));
        assert.equal(files.length, 1);
        // Export only the file bytes, without Windows Zone.Identifier streams.
        writeFileSync(join(out, 'tower.design.json'), readFileSync(join(downloads, files[0])), {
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
  if (smoke) {
    assert.ok(!existsSync(root));
    writeFileSync(
      join(out, 'smoke.json'),
      JSON.stringify(
        {
          ...result,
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
