import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { verifyPipeline } from '../../formal/lean/nested/pipeline.mjs';
import { expected } from '../../formal/lean/temporal-json/kernel.mjs';

// Reconstruct each #eval line from its recorded fields. Inject only the
// checker's stdout, leaving the production receipt builder under test.
function fixture(name) {
  const file = new URL('../../docs/evidence/hdl/nested/' + name + '.json', import.meta.url);
  const { behavior, receipts } = JSON.parse(readFileSync(file));
  const { goals, width, model, changed, observed, held, quiet, active } = behavior;
  const fault = name.split('-')[1];
  let witness;
  if (held)
    witness = [
      [changed, observed],
      [[quiet, active], held],
    ];
  else if (changed)
    witness = [
      [changed, observed],
      [quiet, active],
    ];
  else if (behavior.data) witness = [[behavior.data], behavior.outputs, behavior.expected];
  else witness = [width, behavior.offset, behavior.actual, behavior.expected];

  function run(value, options = {}) {
    return verifyPipeline({
      summary: receipts[0],
      fault,
      compile() {},
      write() {},
      lean: () => JSON.stringify(value) + '\n' + expected(goals),
      ...options,
    });
  }
  assert.equal(JSON.stringify(run(witness)), JSON.stringify(behavior));
  assert.throws(() => run(witness, { summary: { module: model, parameters: { W: width + 1 } } }));
  assert.throws(() => run(witness, { summary: { module: 'other', parameters: { W: width } } }));
  assert.throws(() => run(witness, { fault: 'unknown' }));
  assert.throws(() => run([...witness, witness[0]]));
  assert.throws(() => run(witness.slice(0, -1)));
  assert.throws(() =>
    run(witness, { lean: () => JSON.stringify(witness) + '\n' + expected(goals.slice(1)) }),
  );
  return { witness, reject: (bad) => assert.throws(() => run(bad)) };
}

for (const name of ['tower8-selected', 'tower8-rotated', 'panel4-crossed']) {
  test(name + ' needs exact pins and the complete first-divergence traces', () => {
    const {
      witness: [ports, traces],
      reject,
    } = fixture(name);
    const segment = name.startsWith('tower');
    const [quiet, active] = segment ? traces[0] : traces;
    const pack = (a, b) => [ports, segment ? [[a, b], traces[1]] : [a, b]];
    reject([ports.toReversed(), traces]);
    reject([[...ports, ports[0]], traces]);
    if (segment) reject([ports, [traces[0], ports[0]]]);
    reject(pack([], []));
    reject(pack([false], [false]));
    reject(pack(quiet, quiet));
    reject(pack(active, quiet));
    reject(pack(quiet, active.map(Number)));
    reject(pack(quiet, [...active.slice(0, -2), true, false]));
    reject(pack(quiet, [...active, true]));
    reject([ports, [...traces, false]]);
  });
}

test('rack4-bypass checks data_3 and both four-bit outputs for all eight rises', () => {
  const {
    witness: [data, actual, required],
    reject,
  } = fixture('rack4-bypass');
  reject([['0100'], actual, required]);
  reject([[...data, ...data], actual, required]);
  reject([data, [], []]);
  reject([data, actual, actual]);
  reject([data, required, actual]);
  reject([data, actual.with(3, '0000'), required]);
  reject([data, actual.with(6, '1001'), required]);
  reject([data, actual, required.with(7, 1000)]);
  reject([data, actual.slice(1), required]);
});

for (const name of ['capture34-reset', 'edge34-early']) {
  test(name + ' checks width, offset and both observed bit values', () => {
    const { witness, reject } = fixture(name);
    const [width, offset, actual, required] = witness;
    reject([width - 1, offset, actual, required]);
    reject([width, offset + 1, actual, required]);
    reject([width, offset, actual, actual]);
    reject([width, offset, required, actual]);
    reject([width, offset, !!actual, !!required]);
    reject(witness.map(String));
  });
}
