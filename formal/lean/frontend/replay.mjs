import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { candidate, compileProof } from '../../../packages/hdl/proof.js';
import { importVerilog } from '../../../packages/hdl/import.js';
import { atInterface } from '../../../packages/hdl/interface.js';
import { emitVerilog } from '../../../packages/hdl/index.js';
import { checkPackage } from '../../../packages/logic-devices/index.js';
import { readVerilog } from '../../../packages/hdl/read-verilog.js';
import { compareLogic } from '../../../packages/equivalence/index.js';

const dir = new URL('../../../docs/evidence/hdl/frontend/', import.meta.url);
const reference = readFileSync(new URL('user.v', dir), 'utf8');
const record = JSON.parse(readFileSync(new URL('saved.proof.json', dir)));
const { ir, contract } = importVerilog(reference, 'gates');
const { logic } = checkPackage(ir, contract);
const emitted = emitVerilog(logic, { style: 'structural' });
const diagram = atInterface({ ...emitted, logic });
const data = candidate(emitted.source, diagram, reference);
const mutate = reference.replace('A | B', 'A & B');
const difference = compareLogic(readVerilog(reference).logic, readVerilog(mutate).logic);
assert.equal(difference.status, 'FAIL');
assert.deepEqual(difference.counterexample.differentOutputs, ['Y']);

async function controls(cwd, exec) {
  const save = (file, value) => writeFileSync(join(cwd, file), value);
  const run = (...args) => exec(['-s', '65536', '-j', '1', '-M', '1536', ...args]);
  async function refuses(args, reason) {
    await assert.rejects(run(...args), (e) => {
      assert.equal(e.code, 1);
      assert.match(e.stdout + e.stderr, reason);
      return true;
    });
  }
  // Keep the token stream and both graphs. A single lexical mutation must
  // invalidate both the frozen-file theorem and a fresh proof from scratch.
  save('actual.v', emitted.source.replace('xor (', 'and ('));
  await refuses(['Audit.lean'], /but is expected to have type\s+frozen =/);
  await refuses(['Prove.lean'], /decide.*proved that the proposition/);
  save('actual.v', emitted.source);
  // The independent grammar sees the real XOR. Only the JS graph is changed.
  const input = JSON.parse(data['candidate.json']);
  input.actual.logic.nodes.find((node) => node.op === 'xor').op = 'and';
  save('candidate.json', JSON.stringify(input));
  await refuses(['Prove.lean'], /decide.*proved that the proposition/);
  // A valid but incorrect reference passes its own parser and graph checks.
  const wrong = candidate(emitted.source, diagram, mutate);
  save('candidate.json', wrong['candidate.json']);
  save('reference.v', mutate);
  await refuses(['Prove.lean'], /decide.*proved that the proposition/);
  // Even a successful build must be rejected if its target was weakened.
  save('candidate.json', data['candidate.json']);
  save('reference.v', reference);
  const proof = readFileSync(join(cwd, 'Prove.lean'), 'utf8');
  save(
    'Prove.lean',
    proof.replace('Verified frozen := verified frozen evidence', 'True := True.intro'),
  );
  assert.equal(await run('-o', 'Prove.olean', 'Prove.lean'), '');
  await refuses(['Audit.lean'], /wrong target: UserCircuit.correct/);
}
const checked = await compileProof(data, {}, controls);
assert.deepEqual(checked, record);
const { goals, axioms, hashes, lean } = checked;
console.log(
  JSON.stringify(
    {
      lean,
      goals,
      axioms,
      hashes,
      counterexample: difference.counterexample,
      rejected: ['stale', 'raw bytes', 'decoded logic', 'wrong reference', 'weakened theorem'],
    },
    null,
    2,
  ),
);
