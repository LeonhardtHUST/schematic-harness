// Windows controller. Only the compiled Win32 private-desktop helper may
// start the packaged client. All communication with WSL stays on loopback.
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
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createConnection, createServer } from 'node:net';
import { tmpdir, release } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';

assert.equal(process.platform, 'win32');
const input = createInterface({ input: process.stdin })[Symbol.asyncIterator]();
const { source, helper, expected, port, download } = JSON.parse((await input.next()).value);
assert.ok(Number.isInteger(port) && port > 1024 && port <= 65535);
const read = (path) => readFileSync(path, 'utf8');
const sha = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');
const send = (value) => console.log(JSON.stringify(value));
const root = mkdtempSync(join(tmpdir(), 'siyuan-native-'));
const bin = join(root, 'bin');
const exe = join(bin, 'SiYuan.exe');
const resources = join(bin, 'resources');
const app = join(resources, 'app');
const guard = join(root, 'native.exe');
const data = join(root, 'roaming', 'SiYuan-Electron');
const marker = join(root, 'fixture.json');
const failure = join(root, 'error.txt');
const loaded = join(root, 'workspace-ready');
const devtools = join(data, 'DevToolsActivePort');
const downloads = join(root, 'downloads');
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
  TEMP: root,
  TMP: root,
  NODE_ENV: 'development',
  HTTP_PROXY: proxy,
  HTTPS_PROXY: proxy,
  NO_PROXY: '127.0.0.1,localhost',
  NODE_USE_ENV_PROXY: '1',
};
const options = { windowsHide: true, cwd: root, env };
let child, done;
const relay = createServer((client) => {
  const upstream = createConnection(port, '127.0.0.1');
  for (const [a, b] of [
    [client, upstream],
    [upstream, client],
  ]) {
    a.on('error', () => b.destroy());
    a.on('close', () => b.destroy());
    a.pipe(b);
  }
});

function stage() {
  for (const dir of [data, env.LOCALAPPDATA, join(root, 'downloads'), join(root, 'workspace')])
    mkdirSync(dir, { recursive: true });
  copyFileSync(helper, guard);
  execFileSync(guard, ['--probe'], options);
  const configDir = join(root, '.config', 'siyuan');
  mkdirSync(configDir, { recursive: true });
  writeFileSync(join(configDir, 'workspace.json'), JSON.stringify([join(root, 'workspace')]));
  function copy(from, to, ...exclude) {
    const copied = spawnSync(
      join(env.Path, 'robocopy.exe'),
      [from, to, '/E', '/MT:8', '/R:0', '/W:0', '/XJ', '/A-:R', ...exclude],
      { ...options, stdio: 'ignore' },
    );
    assert.equal(copied.status, 1, 'Failed to copy the desktop release');
  }
  copy(source, bin, '/XD', 'resources');
  copy(join(source, 'resources', 'app'), app);
  copy(join(source, 'resources', 'appearance', 'langs'), join(resources, 'appearance', 'langs'));
  mkdirSync(join(resources, 'stage'));
  copyFileSync(
    join(source, 'resources', 'stage', 'icon-large.png'),
    join(resources, 'stage', 'icon-large.png'),
  );
  const manifest = join(app, 'package.json');
  assert.equal(sha(exe), expected.desktop);
  assert.equal(sha(manifest), expected.package);
  for (const file of ['main', 'preload'])
    assert.equal(sha(join(app, 'electron-dist', file + '.js')), expected[file]);
  const config = JSON.parse(read(manifest));
  assert.equal(config.main, 'electron-dist/main.js');
  copyFileSync(new URL('./siyuan-native-entry.cjs', import.meta.url), join(app, 'fixture.cjs'));
  writeFileSync(manifest, JSON.stringify({ ...config, main: 'fixture.cjs' }));
  // The external development kernel branch checks for the kernel path but
  // must never launch it. Provide a non-executable marker, not a Windows kernel.
  mkdirSync(join(resources, 'kernel'));
  writeFileSync(join(resources, 'kernel', 'SiYuan-Kernel.exe'), 'External kernel only', {
    flag: 'wx',
  });
}
async function open() {
  assert.ok(!child && relay.listening);
  for (const file of [marker, devtools, loaded]) rmSync(file, { force: true });
  child = spawn(
    guard,
    [
      exe,
      '--workspace=' + join(root, 'workspace'),
      '--user-data-dir=' + data,
      '--lang=en',
      '--disable-gpu',
      '--disable-background-networking',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
      '--proxy-server=' + proxy,
      '--force-device-scale-factor=1',
      '--remote-debugging-port=0',
    ],
    { ...options, cwd: bin, stdio: ['pipe', 'pipe', 'ignore'] },
  );
  done = once(child, 'exit');
  let ready = '';
  child.stdout.on('data', (bytes) => (ready += bytes));
  for (let i = 0; i < 450; i++) {
    if (existsSync(failure)) throw Error('Startup error: ' + read(failure));
    if (child.exitCode !== null) throw Error('Private desktop exited: ' + child.exitCode);
    // The first Chromium window is a splash screen, closed during startup.
    // Connect only after the workspace renderer has finished loading.
    if (ready === 'ready\n' && existsSync(marker) && existsSync(devtools) && existsSync(loaded)) {
      const [port, path] = read(devtools).split(/\r?\n/);
      assert.match(port, /^\d{1,5}$/);
      assert.match(path, /^\/devtools\/browser\/[0-9a-f-]{36}$/);
      const desktop = { ...JSON.parse(read(marker)), privateDesktop: true, windows: release() };
      assert.equal(desktop.protocolIntercepted, 'siyuan');
      send({ pid: child.pid, endpoint: 'ws://127.0.0.1:' + port + path, desktop, downloads });
      return;
    }
    await delay(100);
  }
  throw Error(
    'Failed to open private SiYuan window: ' +
      JSON.stringify([ready, existsSync(marker), existsSync(devtools), existsSync(loaded)]),
  );
}
async function stop() {
  if (!child) return;
  child.stdin.end();
  const result = await done;
  child = undefined;
  if (existsSync(failure)) throw Error('Startup error: ' + read(failure));
  assert.deepEqual(result, [0, null], 'SiYuan job failed to exit cleanly');
}

async function serve() {
  // Reserve the client's fixed external kernel port before launch. An
  // occupied address must fail, never attach to an existing instance.
  relay.listen({ port: 6806, host: '127.0.0.1', exclusive: true });
  try {
    await once(relay, 'listening');
  } catch (error) {
    if (error.code !== 'EADDRINUSE') throw error;
    send('port busy');
    return;
  }
  stage();
  send('staged');
  for await (const command of input) {
    if (command === 'open') await open();
    else if (command === 'stop') {
      await stop();
      send('stopped');
    } else if (['ir', 'design'].includes(command)) {
      const suffix = '.' + command + '.json';
      const files = readdirSync(downloads).filter((file) => file.endsWith(suffix));
      assert.equal(files.length, 1);
      writeFileSync(join(download, 'panel' + suffix), readFileSync(join(downloads, files[0])), {
        flag: 'wx',
      });
      send('downloaded');
    } else throw Error('Unexpected private desktop command');
  }
}

try {
  await serve();
} finally {
  try {
    await stop();
  } finally {
    relay.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 12, retryDelay: 200 });
  }
}
assert.ok(!existsSync(root));
send('cleaned');
