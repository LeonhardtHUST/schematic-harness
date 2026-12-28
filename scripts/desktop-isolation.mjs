import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { networkInterfaces } from 'node:os';

// Do not open a desktop on the user's Windows/Wayland display. The test
// launchers run in their own PID and network namespaces with xvfb-run.
export function requireOfflineDisplay() {
  assert.equal(process.platform, 'linux');
  assert.deepEqual(Object.keys(networkInterfaces()), ['lo']);
  const { DISPLAY } = process.env;
  assert.match(DISPLAY, /^:\d+$/);
  const displays = execFileSync('pgrep', ['-a', '-x', 'Xvfb'], { encoding: 'utf8' });
  assert.ok(
    displays.split('\n').some((line) => line.split(' ').includes(DISPLAY)),
    'Use a private xvfb-run display',
  );
}
