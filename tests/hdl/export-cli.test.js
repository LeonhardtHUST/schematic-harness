import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createOperations } from '../../packages/protocol/operations.js';
import { validateLogicIR } from '../../packages/logic/index.js';

const path = (file) => fileURLToPath(new URL('../../' + file, import.meta.url));
const sample = path('docs/evidence/multistage/adder/input.ir.json');
const fixture = path('docs/evidence/hdl/adder');
const contract = join(fixture, 'interface.json');
function run(input, ports, out) {
  const result = spawnSync(process.execPath, [path('scripts/hdl-export.mjs'), input, ports, out], {
    encoding: 'utf8',
    timeout: 30000,
  });
  if (result.error) throw result.error;
  return result;
}

test('export CLI creates both checked files and refuses overwrites or invalid evidence', async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'export-adder-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const out = join(tmp, 'new');
  const first = run(sample, contract, out);
  assert.equal(first.status, 0, first.stderr);
  assert.notEqual(run(sample, contract, out).status, 0);
  for (const style of ['assign', 'structural']) {
    assert.deepEqual(
      readFileSync(join(out, style + '.v')),
      readFileSync(join(fixture, style + '.v')),
    );
    const map = JSON.parse(readFileSync(join(out, style + '.map.json')));
    assert.deepEqual(map.nodes['U3.A'].args, ['U1_A', 'U2_A']);
  }
  validateLogicIR(JSON.parse(readFileSync(join(out, 'logic.json'))));
  assert.equal(JSON.parse(readFileSync(join(out, 'origins.json')))['U3.A'].net, 'COUT');
  const bad = join(tmp, 'bad.json');
  const blocked = join(tmp, 'blocked');
  writeFileSync(bad, '{"module":"a","module":"b"}');
  assert.match(run(sample, bad, blocked).stderr, /Invalid or oversized JSON/);
  const photo = JSON.parse(readFileSync(sample));
  photo.source = { kind: 'photo' };
  photo.read_status = 'author-confirmed';
  photo.interpretation.convention_verified = true;
  const { data } = await createOperations({}).operate({ action: 'validate', ir: photo });
  assert.ok(data.revision_state);
  writeFileSync(bad, JSON.stringify({ ...photo, revision_state: data.revision_state }));
  assert.match(run(bad, contract, blocked).stderr, /IR_CONFIRMATION_UNVERIFIED/);
  assert.ok(!existsSync(blocked));
});
