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
const width = Number(process.argv[2] ?? 64);
assert.ok([64, 72, 96].includes(width), 'Expected 64, 72 or 96 gates');
const name = width === 64 ? 'pinch' : 'pinch' + width;
const { ir, contract } = importVerilog(read(name + '.v'), 'gates');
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
    if (width > 64) {
      // Change one byte on either side of a chunk boundary and in the tail.
      const source = join(cwd, 'actual.v');
      const bytes = readFileSync(source);
      for (const i of [255, 256, bytes.length - 1]) {
        const changed = Buffer.from(bytes);
        changed[i] ^= 1;
        writeFileSync(source, changed);
        await refuse('ConeAudit', /type mismatch[\s\S]*frozen = frozen/);
      }
      writeFileSync(source, bytes);
    }
    // Both names have bucket tag 216. The index must compare the entire key.
    const swapped = structuredClone(physical);
    assert.deepEqual(swapped[8], ['A', 'X0', 'B', 'X1', 'Y', 'Y0']);
    swapped[8][1] = 'X44';
    save(swapped);
    await refuse('ConePins', /type mismatch|expected to have type/);
    await refuse(
      'ConeBoard',
      width === 64
        ? /application type mismatch[\s\S]*fastChecked/
        : /declaration type mismatch, 'ConeBoard.graphEq'/,
    );
    // Adding an identical pair cannot affect the label set or first lookup.
    // Only the uniqueness requirement excludes the duplicated key.
    const duplicate = structuredClone(physical);
    duplicate[6].push('X0', 'X0');
    save(duplicate);
    await refuse(
      'ConeBoard',
      width === 64
        ? /application type mismatch[\s\S]*fastChecked/
        : /declaration type mismatch, 'ConeBoard.assembleEq'/,
    );
  },
);
assert.equal(proof.status, 'PROVED');
assert.equal(proof.certificate.outputs.length, width);
assert.deepEqual(proof.certificate, JSON.parse(read(name + '.proof.json')));
console.log(`${width} outputs proved. Stale binding, colliding wire and duplicate key rejected.`);
