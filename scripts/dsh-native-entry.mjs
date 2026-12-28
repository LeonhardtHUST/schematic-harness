// Loaded only from resources/app in the temporary Windows release copy.
import { app } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.env.USERPROFILE;
const archive = join(process.resourcesPath, 'release', 'app.asar');
const data = join(root, 'desktop');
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

function external(url) {
  return (
    /^https?:/i.test(url) && !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)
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

await import(pathToFileURL(join(archive, manifest.main)).href);
