import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { candidate } from '../../../packages/hdl/proof.js';
import { planCones, proveCones, replayCones } from '../../../packages/hdl/proof-cones.js';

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
assert.equal(clipped.status, 'PARTIAL');
assert.equal(clipped.reason, 'CONE_LIMIT');
assert.equal(single.status, 'PARTIAL');
assert.equal(single.reason, 'OUTPUT_SUBSET');
assert.equal(single.certificate.outputs.length, 1);
assert.equal(single.certificate.outputs[0].name, 'Y11');
const { goals, lean, axioms } = wide.certificate;
const modules = Object.fromEntries(
  Object.entries(wide.certificate.hashes).filter(([name]) => name.endsWith('.lean')),
);
function summarize({ certificate: record }, file, reference, selected) {
  assert.deepEqual(record.axioms, []);
  assert.equal(record.lean, lean);
  for (const [module, hash] of Object.entries(modules)) assert.equal(record.hashes[module], hash);
  assert.deepEqual(record.goals, record.complete ? goals : goals.slice(0, -1));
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
        summarize(clipped, 'neighbors.v', 'reverse.v'),
        summarize(single, 'neighbors.v', 'reverse.v', ['Y11']),
      ],
      rejected: [
        'stale bytes',
        'missing input in support',
        'incomplete coverage',
        'wrong gate with colliding names',
      ],
    },
    null,
    2,
  ),
);
