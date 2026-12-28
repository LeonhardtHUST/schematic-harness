// Linux integration check. Observe a real deadline killing the first Lean
// process, then verify the surviving theorem and retry the omitted output.
import assert from 'node:assert/strict';
import { channel } from 'node:diagnostics_channel';
import { readFileSync } from 'node:fs';
import { candidate } from '../../../packages/hdl/proof.js';
import { proveCones, replayCones } from '../../../packages/hdl/proof-cones.js';

const file = new URL('../../../docs/evidence/hdl/scaled/mixed.v', import.meta.url);
const files = candidate(readFileSync(file, 'utf8'));
const lean = process.env.SCHEMATIC_LEAN || 'lean';
const initialMs = 100;
const attempts = [];
const children = channel('child_process');
function observe({ process: child }) {
  child.once('exit', (code, signal) => {
    if (child.spawnargs.at(-1) === 'ConeCircuit.lean') attempts.push({ code, signal });
  });
}
children.subscribe(observe);
const run = await proveCones(files, { lean, initialMs });
children.unsubscribe(observe);
assert.deepEqual(attempts, [
  { code: null, signal: 'SIGKILL' },
  { code: 0, signal: null },
  { code: 0, signal: null },
]);
assert.equal(run.status, 'PARTIAL');
assert.equal(run.reason, 'LIMIT');
const { certificate } = run;
assert.deepEqual(
  certificate.outputs.map((p) => [p.name, p.status, p.reason]),
  [
    ['FIRST', 'PROVED', undefined],
    ['MIDDLE', 'PROVED', undefined],
    ['THIRD', 'UNKNOWN', 'LIMIT'],
  ],
);
assert.ok(!certificate.goals.includes('ConeCircuit.complete'));
assert.deepEqual(await replayCones(certificate, { lean }), run);
const retry = await replayCones(certificate, { lean, outputs: ['THIRD'] });
assert.equal(retry.reason, 'OUTPUT_SUBSET');
assert.equal(retry.certificate.complete, false);
assert.deepEqual(retry.certificate.outputs, [
  { name: 'THIRD', support: ['A', 'B'], status: 'PROVED' },
]);
console.log(
  JSON.stringify({ initialMs, attempts, certificate, retry: retry.certificate.outputs }, null, 2),
);
