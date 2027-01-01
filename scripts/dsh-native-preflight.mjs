// Only read the installed release. Do not start the application or its updater.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

const resources = process.argv[2];
assert.ok(resources, 'Provide the Windows DSH resources directory');
const release = JSON.parse(
  readFileSync(new URL('../docs/evidence/hdl/dsh-release/desktop.json', import.meta.url)),
);
async function hash(name) {
  const output = createHash('sha256');
  for await (const block of createReadStream(join(resources, name))) output.update(block);
  return output.digest('hex');
}
const executable = 'DeepSeek Harness.exe';
const exe = await hash(join('..', executable));
const asar = await hash('app.asar');
assert.equal(exe, release.exe);
assert.equal(asar, release.asar);
assert.ok(!existsSync(join(resources, 'app', 'package.json')), 'Unexpected unpacked entry');
const config = readFileSync(join(resources, 'app-update.yml'));
const { provider, channel } = parse(config.toString());
assert.equal(provider, 'generic');
assert.equal(channel, 'nightly');
const report = {
  scope: 'installation-files',
  launched: false,
  version: release.version,
  executable,
  hashes: { exe, asar, update: createHash('sha256').update(config).digest('hex') },
  updater: { provider, channel, contacted: false },
};
console.log(JSON.stringify(report, null, 2));
