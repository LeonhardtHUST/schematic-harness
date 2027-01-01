import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { compareLogic } from '../../packages/equivalence/index.js';
import { candidate } from '../../packages/hdl/proof.js';
import { checkBatches, planCones } from '../../packages/hdl/proof-cones.js';
import { readVerilog } from '../../packages/hdl/read-verilog.js';
import { evaluateLogic } from '../../packages/logic/index.js';

const fixture = (name) =>
  readFileSync(new URL('../../docs/evidence/hdl/scaled/' + name, import.meta.url), 'utf8');
const source = fixture('neighbors.v');
const reverse = fixture('reverse.v');
const identical = reverse.replace('Z = X23 ^', 'Z = (X23 & X23) ^');
const faulty = reverse.replace('Z = X23 ^', 'Z = (X23 & X22) ^');
const inputs = Array.from({ length: 24 }, (_, i) => 'X' + i);

test('the same support limit covers both an identity and a real parity fault', () => {
  const actual = readVerilog(source).logic;
  const [reordered, identity, fault] = [reverse, identical, faulty].map((text) => {
    const spec = readVerilog(text).logic;
    assert.equal(compareLogic(actual, spec).status, 'UNKNOWN');
    return spec;
  });
  const zero = Object.fromEntries(inputs.map((name) => [name, 0]));

  // Independent truth table for the changed term, with both lower parity values.
  for (const X0 of [0, 1])
    for (const X22 of [0, 1])
      for (const X23 of [0, 1]) {
        const row = { ...zero, X0, X22, X23 };
        const expected = evaluateLogic(actual, row);
        assert.equal(expected.Z, X0 ^ X22 ^ X23);
        assert.deepEqual(evaluateLogic(reordered, row), expected);
        assert.deepEqual(evaluateLogic(identity, row), expected);
        assert.deepEqual(evaluateLogic(fault, row), {
          ...expected,
          Z: X0 ^ X22 ^ (X23 & X22),
        });
      }
});

test('a nonlinear parity fault stays outside every submitted batch, including Z alone', async () => {
  const plan = (reference, outputs) => planCones(candidate(source, undefined, reference), outputs);
  const baseline = plan(reverse);
  const mixed = plan(faulty);
  const unknown = { name: 'Z', support: [...inputs].sort(), reason: 'SUPPORT_LIMIT' };
  assert.deepEqual(baseline.at(-1), { name: 'Z', support: unknown.support });
  assert.deepEqual(mixed, plan(identical));
  assert.deepEqual(mixed, [...baseline.slice(0, -1), unknown]);
  const batches = [];
  const record = async (batch) => batches.push(batch.map((p) => p.name));
  await checkBatches(mixed, record);
  assert.deepEqual(batches, [Array.from({ length: 24 }, (_, i) => 'Y' + i)]);
  const single = plan(faulty, ['Z']);
  assert.deepEqual(single, [unknown]);
  assert.deepEqual(await checkBatches(single, assert.fail), []);
});
