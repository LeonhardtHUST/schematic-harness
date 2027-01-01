// Replay concrete evidence from a fresh Lean build for each case, including
// negative controls. Compare JSON values independently of whitespace and object key order.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const folders = { hosts: 'host-proof', vector: 'state-vector' };
for (const suite of [
  'hierarchy',
  'sequential',
  'hosts',
  'schedule',
  'generate',
  'vector',
  'schedule-trace',
  'cones',
  'cse',
  'registers',
  'certificate',
  'frontend',
  'elaboration',
  'sv-frontend',
  'physical',
  'exchange',
  'composition',
  'scaled',
  'scaled-json',
  'sequential-diagram',
  'nested',
  'temporal-json',
  'elaboration-json',
  'artifact-json',
]) {
  check(suite, 'replay', 'report');
}
check('temporal-json', 'source', 'source');
check('temporal-json', 'replay', 'indexed', '--indexed');

function check(suite, runner, archive, ...args) {
  const file = 'docs/evidence/hdl/' + (folders[suite] ?? suite) + '/' + archive + '.json';
  const replay = execFileSync(
    process.execPath,
    ['formal/lean/' + suite + '/' + runner + '.mjs', ...args],
    {
      encoding: 'utf8',
    },
  );
  assert.deepEqual(JSON.parse(replay), JSON.parse(readFileSync(file, 'utf8')));
  console.log('Verified', file);
}
