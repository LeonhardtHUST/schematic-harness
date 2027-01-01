// This entry runs only in a disposable copy. The original packaged main
// uses its external development kernel, so Windows never runs a Go kernel.
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { writeFileSync } = require('node:fs');
const { join } = require('node:path');
const electron = require('electron');
const { app, shell, globalShortcut, Notification } = electron;
const home = process.env.USERPROFILE;
const data = join(home, 'roaming', 'SiYuan-Electron');
function fail(error) {
  const message = String(error.message ?? error)
    .replaceAll(home, '<fixture>')
    .split('\n')[0];
  writeFileSync(join(home, 'error.txt'), message);
  process.exit(1);
}
assert.equal(process.platform, 'win32');
assert.equal(process.env.NODE_ENV, 'development');
assert.equal(process.resourcesPath, join(home, 'bin', 'resources'));
assert.ok(app.isPackaged);
assert.equal(app.getPath('userData'), data);
assert.equal(app.getVersion(), '3.9.1');
assert.ok(process.argv.includes('--workspace=' + join(home, 'workspace')));
process.prependOnceListener('uncaughtException', fail);
process.prependOnceListener('unhandledRejection', fail);
app.setPath('home', home);
app.setPath('appData', join(home, 'roaming'));
app.setPath('crashDumps', home);
app.setPath('downloads', join(home, 'downloads'));

// An isolated desktop does not itself isolate the registry, system shell,
// global keyboard shortcuts or notification area.
app.setAsDefaultProtocolClient = (scheme) => {
  assert.equal(scheme, 'siyuan');
  assert.equal(app.getPath('userData'), data);
  writeFileSync(
    join(home, 'fixture.json'),
    JSON.stringify({
      version: app.getVersion(),
      packaged: app.isPackaged,
      electron: process.versions.electron,
      protocolIntercepted: scheme,
      externalDevelopmentKernel: true,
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
class PrivateTray extends EventEmitter {
  setToolTip() {}
  setContextMenu() {}
  destroy() {}
  isDestroyed() {
    return false;
  }
}
// Electron exposes Tray as a read-only getter. Supply a test double through
// this process's CommonJS module cache and verify the substitution before boot.
const id = require.resolve('electron');
require.cache[id] = {
  ...require.cache[id],
  exports: Object.create(electron, { Tray: { value: PrivateTray } }),
};
assert.equal(require('electron').Tray, PrivateTray);
const subprocess = require('node:child_process');
for (const name of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork'])
  subprocess[name] = () => {
    throw Error('No child programs in the isolated client');
  };

function permitted(url) {
  if (!/^(https?|wss?):/i.test(url)) return true;
  return ['127.0.0.1:6806', '127.0.0.1:47831'].includes(new URL(url).host);
}
app.on('session-created', (session) => {
  session.webRequest.onBeforeRequest(({ url }, reply) => reply({ cancel: !permitted(url) }));
});
const fetch = globalThis.fetch;
globalThis.fetch = (request, ...options) => {
  if (!permitted(request.url ?? String(request))) return Promise.reject(Error('Offline fixture'));
  return fetch(request, ...options);
};
app.on('browser-window-created', (_event, win) => {
  win.webContents.on('did-finish-load', () => {
    if (win.webContents.getURL().startsWith('https://127.0.0.1:6806/stage/build/app/')) {
      win.setSize(1600, 1000);
      writeFileSync(join(home, 'workspace-ready'), '');
    }
  });
});
require('./electron-dist/main.js');
