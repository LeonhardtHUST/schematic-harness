import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

test('inconclusive CLI imports do not create an unchecked drawing', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hdl-budget-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'big.v');
  const inputs = Array.from({ length: 17 }, (_, i) => 'a' + i);
  writeFileSync(
    file,
    'module big(input ' +
      inputs.join(',') +
      ',output Y); assign Y=' +
      inputs.join(' ^ ') +
      '; endmodule',
  );
  const cli = fileURLToPath(new URL('../../scripts/hdl-import.mjs', import.meta.url));
  for (const args of [[], ['--lower-xor']]) {
    const output = join(dir, 'out');
    const r = spawnSync(process.execPath, [cli, file, output, ...args], { encoding: 'utf8' });
    assert.equal(r.status, 2, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), {
      status: 'UNKNOWN',
      checked: 0,
      reason: 'BUDGET_EXCEEDED',
    });
    assert.equal(existsSync(output), false);
  }
});
