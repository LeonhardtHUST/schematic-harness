import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { atInterface } from '../../../packages/hdl/interface.js';
import { importVerilog } from '../../../packages/hdl/import.js';
import { emitVerilog } from '../../../packages/hdl/index.js';
import { pinTable } from '../../../packages/hdl/pin-table.js';
import { candidate, compileProof } from '../../../packages/hdl/proof.js';
import { checkPackage } from '../../../packages/logic-devices/index.js';

const source = readFileSync(
  new URL('../../../docs/evidence/hdl/frontend/pair.v', import.meta.url),
  'utf8',
);
const { ir, contract } = importVerilog(source, 'packages');
const { logic } = checkPackage(ir, contract);
const design = { logic, ...emitVerilog(logic) };
const physical = pinTable(ir, contract, design.ports);
const files = candidate(design.source, atInterface(design), source);
const rejected = [];
async function controls(dir, exec) {
  const save = (name, text) => writeFileSync(join(dir, name), text);
  const refuses = async (file, reason) => {
    await assert.rejects(exec(['-s', '65536', '-j', '1', '-M', '1536', file]), (e) => {
      assert.equal(e.code, 1);
      assert.match(e.stdout + e.stderr, reason);
      return true;
    });
  };
  for (const [label, change] of [
    ['crossed input', (r) => (r[8][1] = 'B')],
    ['wrong supply', (r) => (r[9][1] = 'VCC')],
    ['undeclared supply', (r) => (r[4] = r[4].filter((net) => net !== r[0][2]))],
    ['stale role', (r) => (r[11][1] = '2')],
    ['shadowed alias', (r) => r[4].push('Z')],
    ['duplicate alias', (r) => r[5].push('Z', 'Y')],
    ['duplicate port', (r) => (r[6][1] = 'B')],
    ['floating spare', (r) => (r[8][7] = 'VCC')],
  ]) {
    const bad = structuredClone(physical);
    change(bad);
    save('physical.json', JSON.stringify(bad));
    await refuses('PinProof.lean', /decide.*proved that the proposition/);
    rejected.push(label);
  }
  // The decoded table is unchanged. Only checking the actual input text
  // detects this valid alternate encoding.
  save('physical.json', JSON.stringify(physical).replace('"A"', '"\\u0041"'));
  await refuses('PinProof.lean', /decide.*proved that the proposition/);
  await refuses('PinAudit.lean', /type mismatch|expected to have type/);
  rejected.push('noncanonical JSON', 'stale table');
  save('physical.json', JSON.stringify(physical));
  save('candidate.json', files['candidate.json'].replace('{"diagram":', '{"unused":0,"diagram":'));
  const args = ['-s', '65536', '-j', '1', '-M', '1536'];
  assert.equal(await exec([...args, '-o', 'Prove.olean', 'Prove.lean']), '');
  await refuses('PinProof.lean', /decide.*proved that the proposition/);
  rejected.push('unconsumed JSON field');
}
const { lean, goals, axioms, hashes } = await compileProof(files, { physical }, controls);
console.log(JSON.stringify({ lean, goals, axioms, hashes, rejected }, null, 2));
