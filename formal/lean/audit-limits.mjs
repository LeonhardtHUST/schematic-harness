import { existsSync } from 'node:fs';

// Stop the direct Lean child while the runner can still reap it and remove
// its work directory. A standalone replay retains its per-module limit.
export function auditLimits(timeout = 180000) {
  const cancel = process.env.SCHEMATIC_AUDIT_CANCEL;
  if (cancel && existsSync(cancel)) throw Error('Audit cancelled');
  const deadline = process.env.SCHEMATIC_AUDIT_DEADLINE;
  if (deadline !== undefined) {
    const left = Number(deadline) - Date.now();
    if (!Number.isSafeInteger(left) || left <= 0) throw Error('Audit deadline exceeded');
    timeout = Math.min(timeout, left);
  }
  return { timeout, killSignal: 'SIGKILL', windowsHide: true };
}
