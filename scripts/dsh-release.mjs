// Disposable Linux Xvfb only. Run the packaged Windows executable through
// Wine with a private registry, a fresh DSH profile and loopback-only CDP.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { requireOfflineDisplay } from './desktop-isolation.mjs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';

const text = (path) => readFileSync(path, 'utf8').trim();
const sha = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');
const name = 'dsh-electronic-schematic';

export async function runRelease({ source, code, out, tarball, advance, verifyPanel }) {
  requireOfflineDisplay();
  const { DISPLAY, XAUTHORITY, PATH, SCHEMATIC_DSH_DIR, SCHEMATIC_DSH_MODULES } = process.env;
  const dir = realpathSync(SCHEMATIC_DSH_DIR);
  assert.ok(dir.startsWith('/tmp/'), 'Provide a disposable copy of the release in /tmp');
  const exe = join(dir, 'DeepSeek Harness.exe');
  const asar = join(dir, 'resources', 'app.asar');
  const modules = realpathSync(SCHEMATIC_DSH_MODULES);
  const root = mkdtempSync('/tmp/dsh-wine-');
  const prefix = join(root, 'prefix');
  const drive = join(prefix, 'drive_c');
  const profile = join(drive, 'fixture/profiles/desktop');
  const plugin = join(profile, 'node_modules', name);
  const env = {
    PATH,
    DISPLAY,
    XAUTHORITY,
    HOME: root,
    TMPDIR: root,
    LANG: 'C.UTF-8',
    WINEPREFIX: prefix,
    WINEARCH: 'win64',
    WINEDEBUG: '-all',
    WINEDLLOVERRIDES: 'mscoree,mshtml,winemenubuilder.exe=d',
    DSH_HOME: 'C:\\fixture',
    SSH_TTY: 'isolated-test',
    DSH_TELEMETRY_DISABLED: '1',
  };
  const opts = { cwd: dir, env, stdio: 'ignore', timeout: 110000 };
  const smoke = process.env.SCHEMATIC_LEAN === '';
  let browser, child;
  const stop = async () => {
    if (browser) {
      await browser.close().catch(() => {});
      browser = undefined;
    }
    try {
      execFileSync('wineserver', ['-k'], opts);
    } catch {
      /* already down */
    }
    if (child?.exitCode === null && child.signalCode === null) child.kill();
  };
  const open = async () => {
    child = spawn(
      'wine',
      [
        exe,
        '--no-sandbox',
        '--disable-gpu',
        '--disable-background-networking',
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows',
        '--remote-debugging-port=9900',
        '--user-data-dir=C:\\testdesktop',
      ],
      { cwd: dir, env, stdio: 'ignore' },
    );
    for (let n = 0; n < 150; n++) {
      assert.equal(child.exitCode, null, 'Packaged DSH exited');
      if (!browser)
        browser = await chromium
          .connectOverCDP('http://127.0.0.1:9900', { timeout: 1500 })
          .catch(() => undefined);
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
      await delay(1000);
    }
    throw Error('DSH desktop did not reach the workspace');
  };
  try {
    // The packaged CLI uses Electron's Node mode. Wine needs regular
    // files for its stdio handles, so avoid a pipe for the version check.
    execFileSync('wine', ['cmd', '/c', 'ver'], opts);
    const versionFile = join(root, 'version.txt');
    const log = openSync(versionFile, 'wx');
    try {
      const cli =
        'Z:' +
        join(asar, 'dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js').replaceAll(
          '/',
          '\\',
        );
      execFileSync('wine', [exe, '--expose-internals', cli, '--version'], {
        ...opts,
        env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
        stdio: ['ignore', log, log],
      });
    } finally {
      closeSync(log);
    }
    const meta = {
      version: text(versionFile),
      electron: text(join(dir, 'version')),
      isolated: true,
      development: false,
      wine: execFileSync('wine', ['--version'], { env, encoding: 'utf8' }).trim(),
      exe: sha(exe),
      asar: sha(asar),
    };
    assert.match(meta.version, /^\d+\.\d+\.\d+/);
    const users = readdirSync(join(drive, 'users')).filter(
      (u) => !['Public', 'Default'].includes(u),
    );
    assert.equal(users.length, 1);
    const workspaceNames = ['workspace', 'workspace2'];
    for (const label of workspaceNames) mkdirSync(join(drive, 'users', users[0], label));
    mkdirSync(plugin, { recursive: true });
    // Wine cannot reliably create pnpm's NTFS junctions. Unpack the
    // original plugin and copy only its offline production dependencies.
    execFileSync('tar', ['xzf', tarball, '--strip-components=1', '-C', plugin]);
    cpSync(modules, join(plugin, 'node_modules'), { dereference: true, recursive: true });
    writeFileSync(
      join(profile, 'package.json'),
      JSON.stringify({
        name: 'dsh-profile-desktop',
        private: true,
        dependencies: { [name]: JSON.parse(text(join(plugin, 'package.json'))).version },
        dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', name] } },
      }),
    );
    const first = await open();
    await first
      .getByText(/^(原理图工作台|Schematic workbench)$/)
      .first()
      .waitFor();
    console.log('DSH release loaded the plugin', meta.version);
    const pid = child.pid;
    await stop();
    const panel = await open();
    assert.notEqual(child.pid, pid);
    console.log('DSH release restarted');
    const cdp = await browser.newBrowserCDPSession();
    await cdp.send('Browser.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: 'C:\\downloads',
      eventsEnabled: true,
    });
    await verifyPanel({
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
      async download(button, proof) {
        const saved = new Promise((resolve, reject) => {
          cdp.on('Browser.downloadProgress', (e) => {
            if (e.state === 'completed') resolve(true);
            if (e.state === 'canceled') reject(Error('Cancelled download'));
          });
        });
        await button.evaluate((el) => el.click());
        assert.ok(
          await Promise.race([saved, delay(30000, false, { ref: false })]),
          'No certificate download',
        );
        const files = readdirSync(join(drive, 'downloads')).filter((name) =>
          name.endsWith('.design.json'),
        );
        assert.equal(files.length, 1);
        cpSync(join(drive, 'downloads', files[0]), join(out, 'tower.design.json'));
        await proof.evaluate((el) => el.scrollIntoView({ block: 'end' }));
        await panel.screenshot({ path: join(out, 'panel.png') });
      },
    });
  } finally {
    await stop();
    rmSync(root, { recursive: true, force: true });
  }
}
