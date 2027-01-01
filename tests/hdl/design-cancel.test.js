import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { prepareDesign, proveDesign } from '../../packages/hdl/design.js';
import { withProofSlot } from '../../packages/hdl/proof.js';
import { desktopDesign } from '../../scripts/desktop-design.mjs';
import { observeCancellation } from '../../scripts/desktop-proof-audit.mjs';

for (const option of ['capture16', 'capture32', 'toggle128', 'W=2', 'W=8', 'panel12', 'duo64']) {
  const { kind, top, width, source } = desktopDesign(option);
  const parameter = 'W=' + width;
  const workingDir = option === 'W=2' ? /lean-nested-/ : /lean-artifact-json-/;
  test(
    `cancelling ${top} ${parameter} stops the runner between Lean modules`,
    {
      skip: process.platform === 'win32', // The temporary executable uses a POSIX shebang.
      timeout: 90000,
    },
    async (t) => {
      const root = mkdtempSync(join(tmpdir(), 'hdl-cancel-test-'));
      t.after(() => rmSync(root, { recursive: true, force: true }));
      const driver = join(root, 'lean.mjs');
      const real =
        process.env.SCHEMATIC_TEST_PROOF === '1' ? process.env.SCHEMATIC_LEAN || 'lean' : null;
      // Exercise the real workbench runner. Pause the second compilation until
      // the parent aborts. In proof mode the driver also invokes the real Lean.
      writeFileSync(
        driver,
        `#!/usr/bin/env node
import { appendFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
const step = process.argv.at(-1);
const log = new URL('calls', import.meta.url);
appendFileSync(log, JSON.stringify([step, process.cwd()]) + '\\n');
if (step === 'Sequential.lean') {
  const end = Date.now() + 20000;
  while (!existsSync(new URL('resume', import.meta.url)) && Date.now() < end) await delay(20);
}
if (!['--version', 'Lowering.lean', 'Sequential.lean'].includes(step)) process.exit(2);
const real = ${JSON.stringify(real)};
if (real) {
  if (spawnSync(real, process.argv.slice(2), { stdio: 'inherit' }).status !== 0) process.exit(1);
} else if (step === '--version') console.log('Lean (version 4.8.0, test)');
else if (step === 'Lowering.lean') {
  for (const goal of ['fourNand', 'expandCorrect', 'lowerCorrect'])
    console.log("'Lowering." + goal + "' does not depend on any axioms");
}
if (step === 'Sequential.lean') appendFileSync(new URL('completed', import.meta.url), 'ok');
`,
        { mode: 0o700 },
      );

      const spec = { kind, top, source, mode: 'packages', params: [parameter] };
      const controller = new AbortController();
      const { signal } = controller;
      const { preview } = prepareDesign(spec);
      const proof = proveDesign(spec, preview.diagram, null, driver, signal);
      const calls = join(root, 'calls');
      const capacity = () =>
        withProofSlot(driver, undefined, () => withProofSlot(driver, undefined, () => true));
      try {
        for (let i = 0; i < 1200; i++) {
          if (existsSync(calls) && readFileSync(calls, 'utf8').includes('Sequential.lean')) break;
          const early = await Promise.race([proof, delay(25)]);
          assert.equal(early, undefined, 'The runner stopped before the second module');
        }
        assert.match(readFileSync(calls, 'utf8'), /Sequential\.lean/);
        controller.abort();
        assert.deepEqual(await capacity(), { status: 'UNKNOWN', reason: 'BUSY' });
      } finally {
        writeFileSync(join(root, 'resume'), '');
      }
      assert.deepEqual(await proof, { status: 'UNKNOWN', reason: 'CANCELLED' });
      assert.equal(readFileSync(join(root, 'completed'), 'utf8'), 'ok');
      const rows = readFileSync(calls, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
      assert.deepEqual(
        rows.map(([step]) => step),
        ['--version', '--version', 'Lowering.lean', 'Sequential.lean'],
      );
      assert.match(rows[1][1], workingDir);
      for (const [, dir] of rows.slice(1)) assert.equal(dirname(dir), rows[0][1]);
      for (const [, dir] of rows) assert.ok(!existsSync(dir));
      assert.deepEqual(getEventListeners(signal, 'abort'), []);
      assert.equal(await capacity(), true);
    },
  );
}

if (process.platform === 'linux' && process.env.SCHEMATIC_TEST_PROOF === '1')
  test('the desktop observer finds the actual Lean process under the design directory', async () => {
    const { kind, top, source } = desktopDesign('W=8');
    const spec = { kind, top, source, mode: 'packages', params: ['W=8'] };
    const { preview } = prepareDesign(spec);
    const controller = new AbortController();
    const proof = proveDesign(
      spec,
      preview.diagram,
      null,
      process.env.SCHEMATIC_LEAN || 'lean',
      controller.signal,
    );
    try {
      const report = await observeCancellation(tmpdir(), () => controller.abort());
      assert.equal(report.processesExited, true);
      assert.equal(report.temporaryDirectoriesRemoved, true);
      assert.equal(report.slotsAvailable, 2);
      assert.deepEqual(await proof, { status: 'UNKNOWN', reason: 'CANCELLED' });
    } finally {
      controller.abort();
      await proof;
    }
  });
