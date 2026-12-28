import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { importVerilog } from '../../../packages/hdl/import.js';
import { atInterface } from '../../../packages/hdl/interface.js';
import { pinTable } from '../../../packages/hdl/pin-table.js';
import { candidate } from '../../../packages/hdl/proof.js';
import { proveCones } from '../../../packages/hdl/proof-cones.js';
import { createOperations } from '../../../packages/protocol/operations.js';

const dir = new URL('../../../docs/evidence/hdl/scaled/', import.meta.url);
const read = (name) => readFileSync(new URL(name, dir), 'utf8');
const { ir, contract } = importVerilog(read('pinch.v'), 'gates');
const { data } = await createOperations({}).operate({
  action: 'verilog',
  ir,
  options: { style: 'structural', contract },
});
const physical = pinTable(ir, contract, data.ports);
const files = candidate(data.source, atInterface(data));
const proof = await proveCones(
  files,
  { lean: process.env.SCHEMATIC_LEAN || 'lean', physical },
  async (cwd, compile) => {
    const save = (rows) => writeFileSync(join(cwd, 'physical.json'), JSON.stringify(rows));
    const refuse = (name, pattern) =>
      assert.rejects(compile(name), (error) => error.code === 1 && pattern.test(error.stdout));
    // Both names have bucket tag 216. The index must compare the entire key.
    const swapped = structuredClone(physical);
    assert.deepEqual(swapped[8], ['A', 'X0', 'B', 'X1', 'Y', 'Y0']);
    swapped[8][1] = 'X44';
    save(swapped);
    await refuse('ConePins', /type mismatch|expected to have type/);
    await refuse('ConeBoard', /application type mismatch[\s\S]*fastChecked/);
    // Adding an identical pair cannot affect the label set or first lookup.
    // Only the uniqueness requirement excludes the duplicated key.
    const duplicate = structuredClone(physical);
    duplicate[6].push('X0', 'X0');
    save(duplicate);
    await refuse('ConeBoard', /application type mismatch[\s\S]*fastChecked/);
  },
);
assert.equal(proof.status, 'PROVED');
assert.deepEqual(proof.certificate, JSON.parse(read('pinch.proof.json')));
console.log('64 outputs proved. Stale binding, colliding wire and duplicate key rejected.');
