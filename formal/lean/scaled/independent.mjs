// Regenerate from the editable gates, never from a saved certificate.
import assert from 'node:assert/strict';
import { channel } from 'node:diagnostics_channel';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { planCones, proveCones } from '../../../packages/hdl/proof-cones.js';
import { candidate } from '../../../packages/hdl/proof.js';
import {
  idleFault,
  parityExamples,
  wideExamples,
  specimen,
  text,
  verifiedFile,
} from './specimens.mjs';

const [name, mode = 'full', output] = process.argv.slice(2);
const idle = mode === 'disabled' || mode === 'enabled';
assert.ok(idle || ['full', 'fault', 'timeout', 'mutations'].includes(mode));
if (mode === 'fault') assert.ok(['pinch96', 'arbiter', ...wideExamples].includes(name));
if (idle) assert.equal(name, 'arbiter16');
if (mode === 'timeout') assert.equal(name, 'pinch96');
if (mode === 'mutations') assert.ok(['pinch96', 'arbiter16', ...wideExamples].includes(name));
const { files, physical, wrongSpec, rewired, wrongOutput } = await specimen(name);
const attempts = [];
channel('child_process').subscribe(({ process: child }) => {
  const start = performance.now();
  child.once('exit', (code, signal) => {
    attempts.push({
      module: child.spawnargs.at(-1),
      code,
      signal,
      ms: Math.round(performance.now() - start),
    });
  });
});

async function mutations(dir, compile, goals) {
  // Only a specific kernel rejection counts. A timeout, syntax error,
  // cancelled check or out-of-memory process is not a passing negative.
  async function reject(module, reason) {
    await assert.rejects(compile(module), (e) => e.code === 1 && reason.test(e.stdout));
  }
  function set(file, value) {
    writeFileSync(join(dir, file), typeof value === 'string' ? value : JSON.stringify(value));
  }
  const selected = JSON.parse(readFileSync(join(dir, 'cones.json'), 'utf8'));
  const missing = structuredClone(selected);
  if (wideExamples.includes(name)) {
    set(
      'Examples.lean',
      readFileSync(
        new URL(
          parityExamples.includes(name) ? './parity/Examples.lean' : './literals/Examples.lean',
          import.meta.url,
        ),
        'utf8',
      ),
    );
    await compile('Examples');
    // Keep the same length and only real inputs. The replacement loses
    // a required variable while duplicating another.
    const support = missing.find((c) => c.name === wrongOutput).support;
    assert.ok(support.length > 17);
    support[0] = support[1];
    set('cones.json', missing);
    await reject('ConeCircuit', /application type mismatch[\s\S]*prepared/);
    if (name === 'busy96' || parityExamples.includes(name)) {
      // Flip a requirement without changing the support. Rebuild all
      // readbacks and schedules so a stale binding cannot explain rejection.
      const old = files['reference.v'];
      const flipped =
        name === 'enable96'
          ? old.replace('(X94 & X95)', "1'b0")
          : name === 'parity96'
            ? old.replace('~(lower ^ upper)', '(lower ^ upper)')
            : old.replace('idle = low & ~X95;', 'idle = low & X95;');
      assert.notEqual(flipped, old);
      const changed = candidate(
        files['actual.v'],
        JSON.parse(files['candidate.json']).diagram,
        flipped,
      );
      assert.deepEqual(planCones(changed), selected);
      set('cones.json', selected);
      set('candidate.json', changed['candidate.json']);
      set('reference.v', flipped);
      await compile('ConeActual');
      await compile('ConeInputs');
      await compile('ConePrepared');
      await reject('ConeCircuit', /application type mismatch[\s\S]*prepared/);
    }
    return;
  }
  if (name === 'arbiter16') {
    // Keep all seventeen names in the input interface but replace the
    // required enable with the other bank's enable.
    const support = missing.find((c) => c.name === 'G15').support;
    assert.equal(support.length, 17);
    assert.equal(support[0], 'E0');
    support[0] = 'E1';
    set('cones.json', missing);
    await reject('ConeCircuit', /application type mismatch[\s\S]*prepared/);
    set(
      'cones.json',
      selected.filter((c) => c.name !== 'G31'),
    );
    await compile('ConeCircuit');
    await compile('ConeAudit', goals);
    await reject('ConeFull', /type mismatch[\s\S]*full/);
    return;
  }
  set('reference.v', files['reference.v'] + ' ');
  await reject('ConeAudit', /type mismatch[\s\S]*frozen = frozen/);
  set('reference.v', files['reference.v']);
  // Keep file sizes fixed on both sides of the first 256-byte boundary.
  for (const file of ['actual.v', 'reference.v']) {
    for (const offset of [255, 256]) {
      const changed = Buffer.from(files[file]);
      changed[offset] ^= 1;
      writeFileSync(join(dir, file), changed);
      await reject('ConeAudit', /type mismatch[\s\S]*frozen = frozen/);
    }
    set(file, files[file]);
  }

  missing.find((c) => c.name === wrongOutput).support.pop();
  set('cones.json', missing);
  await reject('ConeCircuit', /application type mismatch[\s\S]*Prune.pairEq/);
  set('cones.json', selected);

  // Read untrusted hints from a different specification, keeping the
  // original frozen bundle. A stale table cannot authorize a proof.
  set('reference.v', wrongSpec['reference.v']);
  set('candidate.json', wrongSpec['candidate.json']);
  await reject('ConePrepared', /declaration type mismatch, 'Prepared.referenceEq'/);
  set('reference.v', files['reference.v']);
  set('candidate.json', files['candidate.json']);

  set('physical.json', rewired.physical);
  await reject('ConePins', /type mismatch|expected to have type/);
  await reject('ConeBoard', /declaration type mismatch, 'ConeBoard.graphEq'/);
  const duplicate = structuredClone(physical);
  duplicate[6].push(...duplicate[6].slice(0, 2));
  set('physical.json', duplicate);
  await reject('ConeBoard', /declaration type mismatch, 'ConeBoard.assembleEq'/);
  set('physical.json', physical);

  // Rebuild both the reference and its readback under a different port
  // name. The number of ports and every gate operation are unchanged.
  const renamed = candidate(
    files['actual.v'],
    JSON.parse(files['candidate.json']).diagram,
    files['reference.v'].replace(/\bX0\b/g, 'UNBOUND'),
  );
  set('reference.v', renamed['reference.v']);
  set('candidate.json', renamed['candidate.json']);
  await compile('ConeActual');
  await reject('ConeInputs', /declaration type mismatch, 'ConeInputs.specPorts'/);
  set('reference.v', files['reference.v']);
  set('candidate.json', files['candidate.json']);
}

const run = await proveCones(
  idle ? idleFault(files, mode === 'enabled') : mode === 'fault' ? wrongSpec : files,
  {
    lean: process.env.SCHEMATIC_LEAN || 'lean',
    physical,
    initialMs: mode === 'timeout' ? 100 : undefined,
  },
  mode === 'mutations' ? mutations : undefined,
);
const { certificate, status, reason } = run;
const unknown = (certificate?.outputs ?? run.outputs).filter((p) => p.status !== 'PROVED');
console.log(
  JSON.stringify({
    name,
    mode,
    status,
    reason,
    attempts,
    unknown,
    counterexample: run.counterexample,
  }),
);
if (mode === 'fault' || mode === 'timeout' || idle) {
  assert.equal(status, 'PARTIAL');
  assert.equal(certificate.complete, false);
  assert.ok(!certificate.goals.includes('ConeCircuit.complete'));
  if (idle) {
    assert.equal(certificate.outputs.length, 34);
    assert.equal(certificate.goals.length, 21);
  }
  if (mode === 'fault' || idle) {
    const high = idle
      ? mode === 'enabled'
        ? ['E1', 'R31']
        : []
      : name === 'arbiter'
        ? ['E3', 'R24', 'R31']
        : name === 'arbiter32'
          ? ['E0', 'R0', 'R31']
          : name === 'enable96'
            ? ['X94']
            : ['X95'];
    const actual = name === 'pinch96' ? 1 : 0;
    const output = idle ? 'I1' : wrongOutput;
    const inputs = certificate.candidate.diagram.ports.filter((p) => p.direction === 'input');
    assert.deepEqual(run.counterexample, {
      output,
      inputs: Object.fromEntries(inputs.map((p) => [p.name, Number(high.includes(p.name))])),
      actual,
      reference: 1 - actual,
    });
    assert.deepEqual(
      unknown.map(({ name, reason }) => [name, reason]),
      [[output, 'CHECK_FAILED']],
    );
  } else {
    const first = attempts.find((p) => p.module === 'ConeCircuit.lean');
    assert.equal(first.signal, 'SIGKILL');
    assert.equal(reason, 'LIMIT');
  }
} else {
  assert.equal(status, 'PROVED');
  assert.ok(certificate.complete);
  assert.equal(
    certificate.goals.length,
    parityExamples.includes(name)
      ? 28
      : wideExamples.includes(name)
        ? 25
        : name === 'arbiter16'
          ? 22
          : 19,
  );
  assert.ok(certificate.goals.includes('ConeCircuit.complete'));
}
assert.deepEqual(certificate.axioms, []);
if (output) writeFileSync(output, JSON.stringify(certificate) + '\n', { flag: 'wx' });
else if (mode !== 'timeout') {
  const file = mode === 'fault' || idle ? name + '.' + mode + '.proof.json' : verifiedFile(name);
  assert.deepEqual(certificate, JSON.parse(text(file)));
}
