import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { kernel } from '../../formal/lean/temporal-json/kernel.mjs';
import { auditLimits } from '../../formal/lean/audit-limits.mjs';
import { withProofSlot } from '../../packages/hdl/proof.js';

test('an audit cannot extend the module limit or start another module after the deadline', () => {
  const prev = process.env.SCHEMATIC_AUDIT_DEADLINE;
  try {
    delete process.env.SCHEMATIC_AUDIT_DEADLINE;
    assert.deepEqual(auditLimits(), { timeout: 180000, killSignal: 'SIGKILL', windowsHide: true });
    process.env.SCHEMATIC_AUDIT_DEADLINE = String(Date.now() + 600000);
    assert.equal(auditLimits(300000).timeout, 300000);
    process.env.SCHEMATIC_AUDIT_DEADLINE = String(Date.now() + 15000);
    const { timeout } = auditLimits();
    assert.ok(timeout > 0 && timeout <= 15000);
    for (const d of ['0', 'invalid', String(Date.now() - 1)]) {
      process.env.SCHEMATIC_AUDIT_DEADLINE = d;
      assert.throws(auditLimits, /deadline exceeded/);
    }
  } finally {
    if (prev === undefined) delete process.env.SCHEMATIC_AUDIT_DEADLINE;
    else process.env.SCHEMATIC_AUDIT_DEADLINE = prev;
  }
});

test('memory pressure stays distinct from an invalid proof or a cancelled request', async () => {
  const result = (details, signal) =>
    withProofSlot('lean', signal, () => {
      throw Object.assign(Error('Lean stopped'), details);
    });
  for (const details of [
    { code: 'ENOMEM' },
    { message: 'spawnSync lean ENOMEM' },
    { stderr: '(kernel) excessive memory consumption detected' },
    { stdout: 'out of memory' },
    { message: 'maximum heartbeats exceeded' },
  ])
    assert.deepEqual(await result(details), { status: 'UNKNOWN', reason: 'LIMIT' });
  assert.deepEqual(await result({ stderr: 'type mismatch' }), {
    status: 'UNKNOWN',
    reason: 'CHECK_FAILED',
  });
  assert.deepEqual(await result({ stderr: 'out of memory' }, AbortSignal.abort()), {
    status: 'UNKNOWN',
    reason: 'CANCELLED',
  });
});

test('two independent modules reserve only idle slots and release both on failure', async () => {
  const run = (action, jobs) => withProofSlot('lean', undefined, action, jobs);
  const slots = (count) => count;
  const together = await run(async (n) => [n, await run(slots)], 2);
  assert.deepEqual(together, [2, { status: 'UNKNOWN', reason: 'BUSY' }]);
  assert.equal(await run(() => run(slots, 2)), 1);
  const result = await run(() => {
    throw Error('bad proof');
  }, 2);
  assert.deepEqual(result, { status: 'UNKNOWN', reason: 'CHECK_FAILED' });
  assert.equal(await run(slots, 2), 2);
});

test(
  'a failed parallel compilation waits for the running sibling and stops both dependency chains',
  { skip: process.platform === 'win32', timeout: 30000 },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'hdl-pair-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const driver = join(root, 'lean.mjs');
    writeFileSync(
      driver,
      `#!/usr/bin/env node
import { existsSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
const step = process.argv.at(-1);
if(step === 'stopped.lean') process.kill(process.pid, 'SIGTERM');
writeFileSync(step, JSON.stringify(process.argv.slice(2)));
if (step === 'A.lean' || step === 'B.lean') {
  // Neither chain can make progress without the other.
  for (let i = 0; !existsSync(step === 'A.lean' ? 'B.lean' : 'A.lean'); i++) {
    if (i > 400) process.exit(3);
    await delay(20);
  }
  if (step === 'A.lean') console.log('unexpected message');
  else {
    await delay(1000);
    writeFileSync('finished', 'done');
  }
}
`,
      { mode: 0o700 },
    );
    const previous = process.env.SCHEMATIC_LEAN;
    process.env.SCHEMATIC_LEAN = driver;
    let pair, lean;
    try {
      ({ pair, lean } = kernel(root));
    } finally {
      if (previous === undefined) delete process.env.SCHEMATIC_LEAN;
      else process.env.SCHEMATIC_LEAN = previous;
    }
    assert.throws(() => lean(['stopped.lean']), /Lean terminated by SIGTERM/);
    await assert.rejects(pair(['A', 'AfterA'], ['B', 'AfterB']), /unexpected message/);
    assert.deepEqual(readdirSync(root).sort(), ['A.lean', 'B.lean', 'finished', 'lean.mjs']);
    for (const name of ['A', 'B']) {
      const args = JSON.parse(readFileSync(join(root, name + '.lean')));
      assert.deepEqual(args, [
        '-j',
        '1',
        '-s',
        '65536',
        '-M',
        '1536',
        '-o',
        name + '.olean',
        name + '.lean',
      ]);
    }
    await pair(['X', 'Y'], ['Z']);
    assert.ok(readdirSync(root).includes('Y.lean'));
  },
);

test(
  'the runner reaps a timed-out Lean child before cleaning its directory and releasing the proof slot',
  {
    skip: process.platform === 'win32',
    timeout: 30000,
  },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'hdl-deadline-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const driver = join(root, 'lean.mjs');
    writeFileSync(
      driver,
      `#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
writeFileSync(new URL("started",import.meta.url),JSON.stringify([process.pid,process.cwd()]));
setTimeout(()=>process.exit(2),20000);
`,
      { mode: 0o700 },
    );
    const file = fileURLToPath(
      new URL('../../formal/lean/artifact-json/replay.mjs', import.meta.url),
    );
    const run = promisify(execFile);
    const result = await withProofSlot(driver, undefined, async () => {
      try {
        return await run(process.execPath, [file, '--workbench-controls'], {
          cwd: root,
          timeout: 15000,
          env: {
            ...process.env,
            TMPDIR: root,
            SCHEMATIC_LEAN: driver,
            SCHEMATIC_AUDIT_DEADLINE: String(Date.now() + 6000),
          },
        });
      } catch (error) {
        assert.equal(error.killed, false);
        assert.match(error.stderr, /ETIMEDOUT/);
        throw error;
      }
    });
    assert.deepEqual(result, { status: 'UNKNOWN', reason: 'LIMIT' });
    const [pid, cwd] = JSON.parse(readFileSync(join(root, 'started'), 'utf8'));
    assert.match(cwd, /lean-artifact-json-/);
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
    assert.deepEqual(readdirSync(root).sort(), ['lean.mjs', 'started']);
    assert.equal(
      await withProofSlot(driver, undefined, () => withProofSlot(driver, undefined, () => true)),
      true,
    );
  },
);
