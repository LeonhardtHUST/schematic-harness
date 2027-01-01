// Loaded only from resources/app in the temporary Windows release copy.
import { app, globalShortcut, Notification, shell } from 'electron';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.env.USERPROFILE;
const archive = join(process.resourcesPath, 'release', 'app.asar');
const data = join(root, 'desktop');
if (process.env.SCHEMATIC_INSTALLING) process.exit(2);
if (
  !app.isPackaged ||
  app.getPath('userData') !== data ||
  join(root, 'bin', 'resources') !== process.resourcesPath
)
  throw Error('Missing isolated profile');
app.setPath('home', root);
app.setPath('appData', process.env.APPDATA);
app.setPath('crashDumps', root);
app.setPath('downloads', join(root, 'downloads'));
app.getAppPath = () => archive;
const manifest = JSON.parse(readFileSync(join(archive, 'package.json'), 'utf8'));
if (app.getVersion() !== manifest.version) throw Error('Release version mismatch');

// A separate desktop does not isolate HKCU. Never register the test copy.
app.setAsDefaultProtocolClient = (scheme) => {
  if (scheme !== 'dsh') throw Error('Unexpected protocol');
  writeFileSync(
    join(data, 'fixture.json'),
    JSON.stringify({
      version: manifest.version,
      electron: process.versions.electron,
      development: !app.isPackaged,
      isolated: app.getPath('userData') === data,
      protocolIntercepted: scheme,
    }),
    { flag: 'wx' },
  );
  return false;
};
app.removeAsDefaultProtocolClient = () => false;
app.setLoginItemSettings = app.setAppUserModelId = () => {};
app.addRecentDocument = app.clearRecentDocuments = () => {};
globalShortcut.register = () => false;
globalShortcut.registerAll = globalShortcut.unregister = globalShortcut.unregisterAll = () => {};
Notification.prototype.show = () => {};
shell.openExternal = shell.openPath = async () => 'Offline fixture';
shell.showItemInFolder = () => {};

function external(url) {
  return (
    /^(https?|wss?):/i.test(url) &&
    !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)
  );
}
app.on('session-created', (session) => {
  session.webRequest.onBeforeRequest(({ url }, reply) => reply({ cancel: external(url) }));
});
const fetch = globalThis.fetch;
globalThis.fetch = (request, ...args) => {
  if (external(request.url ?? String(request))) return Promise.reject(Error('Offline fixture'));
  return fetch(request, ...args);
};

// Launch the packaged installer inside the same private desktop and Job.
// The temporary profile links its two dependencies to the offline bundle.
const profile = join(root, 'home', 'profiles', 'desktop');
const plugin = 'dsh-electronic-schematic';
if (!existsSync(join(profile, 'node_modules', plugin, 'package.json'))) {
  const dsh = join(archive, 'dsh');
  const cli = join(dsh, 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js');
  const install = spawnSync(
    process.execPath,
    [
      '--expose-internals',
      cli,
      'plugin',
      '--profile',
      'desktop',
      'add',
      join(root, 'plugin.tgz'),
      '--ignore-scripts',
    ],
    {
      cwd: root,
      windowsHide: true,
      timeout: 75000,
      encoding: 'utf8',
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        SCHEMATIC_INSTALLING: '1',
        npm_config_registry: 'http://127.0.0.1:1/',
        npm_config_ignore_scripts: 'true',
        COREPACK_ENABLE_NETWORK: '0',
      },
    },
  );
  if (install.status !== 0) {
    const error = String(install.error ?? '') + install.stderr + install.stdout;
    writeFileSync(
      join(data, 'install-error.txt'),
      error.replaceAll(root, '<fixture>').slice(-1600),
    );
    process.exit(1);
  }
  writeFileSync(join(data, 'installed'), 'offline-cli', { flag: 'wx' });
}

await import(pathToFileURL(join(archive, manifest.main)).href);
