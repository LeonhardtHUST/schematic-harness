// Observe only the WSL service's own audit and Lean descendants. The normal
// runner and Lean executable are unchanged during the Windows panel test.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readlinkSync } from 'node:fs';
import { basename, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { withProofSlot } from '../packages/hdl/proof.js';

function children(pid) {
  return readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').match(/\d+/g) ?? [];
}

function compiling(root) {
  for (const runner of children(process.pid)) {
    try {
      const design = readlinkSync(`/proc/${runner}/cwd`);
      if (!design.startsWith(join(root, 'hdl-design-'))) continue;
      for (const pid of children(runner)) {
        const work = readlinkSync(`/proc/${pid}/cwd`);
        if (!work.startsWith(join(design, 'lean-'))) continue;
        const args = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0');
        if (basename(args[0]) === 'lean' && args.at(-2)?.endsWith('.lean'))
          return { pid, runner, design, work, module: basename(args.at(-2)) };
      }
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ESRCH') throw error;
    }
  }
}

async function until(test) {
  const end = Date.now() + 60000;
  while (Date.now() < end) {
    const value = test();
    if (value) return value;
    await delay(15);
  }
  throw Error('Timed out observing native proof cancellation');
}

async function checkCleanup(root, audit) {
  await until(() => existsSync(join(audit.design, '.cancelled')));
  const active = compiling(root);
  assert.equal(active?.design, audit.design, 'No Lean process at cancellation');
  const capacity = () =>
    withProofSlot('lean', undefined, () => withProofSlot('lean', undefined, () => true));
  assert.deepEqual(await capacity(), { status: 'UNKNOWN', reason: 'BUSY' });
  await until(() => !existsSync(audit.design));
  assert.ok(!existsSync(audit.work));
  for (const pid of [active.pid, active.runner]) assert.ok(!existsSync('/proc/' + pid));
  assert.equal(await capacity(), true);
  return {
    module: active.module,
    markerObserved: true,
    slotBusyAtCancellation: true,
    processesExited: true,
    temporaryDirectoriesRemoved: true,
    slotsAvailable: 2,
  };
}

export async function observeCancellation(root, trigger) {
  const audit = await until(() => compiling(root));
  // The UI may finish dismissing its panel after the server closes the
  // request. Watch the marker immediately, in parallel with the UI action.
  const [, report] = await Promise.all([trigger(), checkCleanup(root, audit)]);
  return report;
}
