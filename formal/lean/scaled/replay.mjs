import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { candidate } from '../../../packages/hdl/proof.js';
import { planCones, proveCones, replayCones } from '../../../packages/hdl/proof-cones.js';
import { importVerilog } from '../../../packages/hdl/import.js';
import { atInterface } from '../../../packages/hdl/interface.js';
import { pinTable } from '../../../packages/hdl/pin-table.js';
import { createOperations } from '../../../packages/protocol/operations.js';

const dir = new URL('../../../docs/evidence/hdl/scaled/', import.meta.url);
const read = (name) => readFileSync(new URL(name, dir), 'utf8');
const neighbors = read('neighbors.v');
const options = { lean: process.env.SCHEMATIC_LEAN || 'lean' };

async function controls(cwd, compile, targets) {
  const save = (name, content) => writeFileSync(join(cwd, name), content);
  async function refuses(name, pattern) {
    await assert.rejects(compile(name), (error) => {
      assert.equal(error.code, 1);
      assert.match(error.stdout + error.stderr, pattern);
      return true;
    });
  }
  const rows = JSON.parse(readFileSync(join(cwd, 'cones.json')));
  save('actual.v', neighbors + ' ');
  await refuses('ConeAudit', /expected to have type|type mismatch/);
  save('actual.v', neighbors);
  const first = rows[0];
  // Y0 has swapped operands. One input cannot justify a two-input split.
  save('cones.json', JSON.stringify([{ ...first, support: first.support.slice(0, 1) }]));
  await refuses('ConeCircuit', /kernel.*declaration type mismatch/);
  // Proving a real subset must not grant the stronger all-output theorem.
  save('cones.json', JSON.stringify([first]));
  await compile('ConeCircuit');
  await compile('ConeAudit', targets);
  await refuses('ConeFull', /application type mismatch[\s\S]*covers frozen cones = true/);
  // Aa and BB have equal bucket tags. A different gate still has to fail
  // even when both schedules and every input/output name are valid.
  const tiny = 'module m(input Aa, BB, output Y); assign Y = Aa ^ BB; endmodule';
  const graph = JSON.parse(candidate(tiny)['candidate.json']).diagram;
  graph.nodes[0].op = 'and';
  const bad = candidate(tiny, graph);
  for (const [name, value] of Object.entries(bad)) save(name, value);
  save('cones.json', JSON.stringify(planCones(bad)));
  await compile('ConeInputs');
  await refuses('ConeCircuit', /kernel.*declaration type mismatch/);
  // A port permutation must use the set comparison. Duplicate an input
  // directly in the file to check that Lean still enforces uniqueness.
  const original = JSON.parse(candidate(tiny)['candidate.json']);
  const ports = original.diagram.ports;
  [ports[0], ports[1]] = [ports[1], ports[0]];
  save('candidate.json', JSON.stringify(original));
  await compile('ConeInputs');
  ports.unshift(ports[0]);
  save('candidate.json', JSON.stringify(original));
  await refuses('ConeInputs', /application type mismatch[\s\S]*readyEq/);
}

const wide = await proveCones(candidate(read('cascade.v')), options);
const full = await proveCones(
  candidate(neighbors, undefined, read('swapped.v')),
  options,
  controls,
);
assert.equal(wide.status, 'PROVED');
assert.equal(full.status, 'PROVED');
const partial = JSON.parse(read('partial.proof.json'));
const clipped = await replayCones(partial, options);
const single = await replayCones(partial, { ...options, outputs: ['Y11'] });
const reverseFull = await proveCones(candidate(neighbors, undefined, read('reverse.v')), options);
assert.equal(reverseFull.status, 'PROVED');
assert.equal(clipped.status, 'PARTIAL');
assert.equal(clipped.reason, 'CONE_LIMIT');
assert.equal(single.status, 'PARTIAL');
assert.equal(single.reason, 'OUTPUT_SUBSET');
assert.equal(single.certificate.outputs.length, 1);
assert.equal(single.certificate.outputs[0].name, 'Y11');

// Make the middle output genuinely different. Only the other two may
// survive a failed joint proof. Both must still bind all the wiring.
const mixed = read('mixed.v');
const { ir, contract } = importVerilog(mixed, 'gates');
const { data } = await createOperations({}).operate({
  action: 'verilog',
  ir,
  options: { style: 'structural', contract },
});
const physical = pinTable(ir, contract, data.ports);
const split = await proveCones(
  candidate(data.source, atInterface(data), mixed.replace('A ^ B', 'A & B')),
  { ...options, physical },
  async (cwd, compile) => {
    const bad = structuredClone(physical);
    assert.deepEqual(bad[8], ['A', 'A', 'B', 'B', 'Y', 'FIRST']);
    bad[8][1] = 'B';
    writeFileSync(join(cwd, 'physical.json'), JSON.stringify(bad));
    await assert.rejects(
      compile('ConePins'),
      (error) => error.code === 1 && /type mismatch|expected to have type/.test(error.stdout),
    );
    await assert.rejects(
      compile('ConeBoard'),
      (error) =>
        error.code === 1 && /application type mismatch[\s\S]*fastChecked/.test(error.stdout),
    );
  },
);
assert.equal(split.status, 'PARTIAL');
const indexed = split.certificate;
assert.ok(indexed.hashes['ConeLookup.lean']);
assert.deepEqual(await replayCones(indexed, options), split);
// Keep report.json reproducible for the original mixed.proof.json.
// Re-run that exact checker and compare both proofs outside module hashes.
const archived = JSON.parse(read('mixed.proof.json'));
const { certificate: recovered } = await replayCones(archived, options);
assert.deepEqual(recovered, archived);
assert.deepEqual({ ...indexed, hashes: recovered.hashes }, recovered);
assert.deepEqual(
  recovered.outputs.map((p) => [p.name, p.status, p.reason]),
  [
    ['FIRST', 'PROVED', undefined],
    ['MIDDLE', 'UNKNOWN', 'CHECK_FAILED'],
    ['THIRD', 'PROVED', undefined],
  ],
);
assert.ok(recovered.goals.includes('ConePins.correct'));
assert.ok(!recovered.goals.includes('ConeCircuit.complete'));
const { goals, lean, axioms } = wide.certificate;
const modules = Object.fromEntries(
  Object.entries(wide.certificate.hashes).filter(([name]) => name.endsWith('.lean')),
);
function summarize({ certificate: record }, file, reference, selected, baseMethod = true) {
  assert.deepEqual(record.axioms, []);
  assert.equal(record.lean, lean);
  if (baseMethod) {
    for (const [module, hash] of Object.entries(modules)) assert.equal(record.hashes[module], hash);
    assert.deepEqual(record.goals, record.complete ? goals : goals.slice(0, -1));
  }
  const hashes = Object.fromEntries(
    Object.entries(record.hashes).filter(([name]) => !name.endsWith('.lean')),
  );
  const { nodes, ports } = record.candidate.actual.logic;
  const skipped = record.outputs
    .filter((p) => p.status === 'UNKNOWN')
    .map(({ name, support, reason }) => ({ name, support, reason }));
  return {
    file,
    reference,
    selected,
    complete: record.complete,
    inputs: ports.filter((p) => p.direction === 'input').length,
    gates: nodes.length,
    proved: record.outputs.length - skipped.length,
    skipped,
    hashes,
  };
}
assert.equal(partial.source, neighbors);
assert.equal(partial.reference, read('reverse.v'));
console.log(
  JSON.stringify(
    {
      lean,
      goals,
      axioms,
      modules,
      cases: [
        summarize(wide, 'cascade.v'),
        summarize(full, 'neighbors.v', 'swapped.v'),
        summarize(reverseFull, 'neighbors.v', 'reverse.v', undefined, false),
        summarize(single, 'neighbors.v', 'reverse.v', ['Y11']),
      ],
      recovered: {
        file: 'mixed.v',
        status: split.status,
        outputs: recovered.outputs,
        goals: recovered.goals,
        hashes: recovered.hashes,
      },
      rejected: [
        'stale bytes',
        'missing input in support',
        'incomplete coverage',
        'wrong gate with colliding names',
        'duplicate input after port permutation',
        'stale pin table',
        'incorrect input pin',
      ],
    },
    null,
    2,
  ),
);
