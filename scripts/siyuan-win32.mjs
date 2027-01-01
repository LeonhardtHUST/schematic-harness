// WSL side of the SiYuan Windows fixture. The only ingress to the disposable
// kernel's network namespace is a socket in its private temporary directory.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createConnection, createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';

const read = (path) => readFileSync(path, 'utf8');
const win = (p) => execFileSync('wslpath', ['-w', resolve(p)], { encoding: 'utf8' }).trim();

export async function startWindows(root, workspace, env, report) {
  const { SIYUAN_STORE_DIR: store, SCHEMATIC_WINDOWS_NODE: node } = process.env;
  assert.ok(store?.startsWith('/mnt/') && node?.startsWith('/mnt/') && node.endsWith('/node.exe'));
  const preflight = JSON.parse(execFileSync('python3', ['scripts/siyuan-native.py', store]));
  assert.deepEqual(preflight, JSON.parse(read('docs/evidence/hdl/siyuan-native/preflight.json')));
  const resources = join(root, 'resources');
  const served = join(resources, 'stage/build/app');
  const installed = join(store, 'app/resources/stage/build/app');
  const files = readdirSync(served).sort();
  assert.deepEqual(files, readdirSync(installed).sort());
  const hash = createHash('sha256');
  for (const name of files) {
    const bytes = readFileSync(join(served, name));
    assert.ok(bytes.equals(readFileSync(join(installed, name))), 'Different frontend: ' + name);
    hash.update(name).update(bytes);
  }
  report.workspaceBuild = hash.digest('hex');
  const helper = join(root, 'native.exe');
  execFileSync('x86_64-w64-mingw32-gcc', [
    '-std=c11',
    '-Wall',
    '-Wextra',
    '-Werror',
    '-municode',
    '-mwindows',
    '-DSIYUAN_DESKTOP',
    'scripts/native-desktop.c',
    '-o',
    helper,
    '-luser32',
  ]);
  const socket = join(root, 'kernel.sock');
  const relay = createServer((client) => {
    const endpoint = createConnection(socket);
    for (const [a, b] of [
      [client, endpoint],
      [endpoint, client],
    ]) {
      a.on('error', () => b.destroy());
      a.on('close', () => b.destroy());
      a.pipe(b);
    }
  });
  relay.listen(38175, '127.0.0.1');
  await once(relay, 'listening');
  const kernel = spawn(
    'unshare',
    [
      '--net',
      '--pid',
      '--fork',
      '--kill-child=KILL',
      '--mount-proc',
      'sh',
      '-ec',
      'ip link set lo up; socat -lf /dev/null UNIX-LISTEN:kernel.sock,fork TCP:127.0.0.1:6806 & exec "$@"',
      'isolated-kernel',
      join(resources, 'kernel/SiYuan-Kernel'),
      'serve',
      '--wd',
      resources,
      '--workspace',
      workspace,
      '--home-dir',
      root,
      '--port',
      '6806',
      '--fixed-port=false',
      '--mode',
      'prod',
      '--lang',
      'en',
    ],
    { cwd: root, env, stdio: ['ignore', 'ignore', 'inherit'] },
  );
  let controller, lines, done, browser, cdp;
  async function request(command) {
    if (command) controller.stdin.write(command + '\n');
    const { value } = await lines.next();
    assert.ok(value, 'Windows controller disconnected');
    return JSON.parse(value);
  }
  async function stop() {
    if (!browser) return;
    await browser.close();
    browser = undefined;
    assert.equal(await request('stop'), 'stopped');
  }
  async function close() {
    relay.close();
    try {
      if (controller) {
        controller.stdin.end();
        const status = await done;
        assert.deepEqual(status, [0, null]);
        assert.equal(await request(), 'cleaned');
      }
    } finally {
      if (kernel.pid && kernel.exitCode === null && kernel.signalCode === null) {
        const exited = once(kernel, 'exit');
        // unshare --fork can ignore SIGTERM while it waits for PID 1.
        // --kill-child removes the isolated kernel and its socket relays.
        kernel.kill('SIGKILL');
        await exited;
      }
    }
  }
  try {
    await once(kernel, 'spawn');
    let ready = false;
    for (let i = 0; i < 300; i++) {
      assert.equal(kernel.exitCode, null, 'Isolated kernel stopped');
      const info = await fetch('http://127.0.0.1:38175/api/system/getWorkspaceInfo', {
        method: 'POST',
        body: '{}',
        redirect: 'error',
        signal: AbortSignal.timeout(2000),
      })
        .then((res) => res.json())
        .catch(() => null);
      if (info?.data?.workspaceDir === workspace && info.data.siyuanVer === preflight.version) {
        ready = true;
        break;
      }
      await delay(200);
    }
    assert.ok(ready && existsSync(socket), 'No matching isolated workspace');
    controller = spawn(node, [win('scripts/siyuan-native.mjs')], {
      stdio: ['pipe', 'pipe', 'inherit'],
      windowsHide: true,
    });
    lines = createInterface({ input: controller.stdout })[Symbol.asyncIterator]();
    done = once(controller, 'exit');
    controller.stdin.write(
      JSON.stringify({
        source: win(join(store, 'app')),
        helper: win(helper),
        expected: preflight.hashes,
        port: relay.address().port,
        download: win(root),
      }) + '\n',
    );
    const state = await request();
    if (state === 'port busy')
      throw Error('SiYuan test port 127.0.0.1:6806 is in use. No desktop was started.');
    assert.equal(state, 'staged');
    return {
      kernel,
      async open() {
        const { endpoint, pid, desktop, downloads } = await request('open');
        assert.match(endpoint, /^ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[0-9a-f-]{36}$/);
        browser = await chromium.connectOverCDP(endpoint, { timeout: 30000 });
        cdp = await browser.newBrowserCDPSession();
        await cdp.send('Browser.setDownloadBehavior', {
          behavior: 'allow',
          downloadPath: downloads,
          eventsEnabled: true,
        });
        this.pid = pid;
        report.desktop = desktop;
        for (let i = 0; i < 100; i++) {
          const page = browser
            .contexts()
            .flatMap((context) => context.pages())
            .find((p) => p.url().startsWith('https://127.0.0.1:6806/stage/build/app/'));
          if (page) return page;
          await delay(200);
        }
        throw Error('Private Windows desktop did not open the isolated workspace');
      },
      async download(button, kind) {
        const { promise, resolve } = Promise.withResolvers();
        const finished = ({ state }) => {
          if (state !== 'inProgress') resolve(state);
        };
        cdp.on('Browser.downloadProgress', finished);
        try {
          await button.evaluate((el) => el.click());
          assert.equal(
            await Promise.race([promise, delay(30000, 'timeout', { ref: false })]),
            'completed',
          );
          assert.equal(await request(kind), 'downloaded');
        } finally {
          cdp.off('Browser.downloadProgress', finished);
        }
      },
      stop,
      close,
    };
  } catch (e) {
    try {
      await close();
    } catch (cleanup) {
      throw new AggregateError([e, cleanup], 'SiYuan startup and cleanup both failed');
    }
    throw e;
  }
}
