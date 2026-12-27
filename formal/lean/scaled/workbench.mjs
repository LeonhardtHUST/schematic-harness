import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { importVerilog } from '../../../packages/hdl/import.js';
import { proveExport } from '../../../packages/hdl/proof.js';
import { createOperations } from '../../../packages/protocol/operations.js';
import { checkBinding } from '../../../packages/workbench/verification.js';

const dir = new URL('../../../docs/evidence/hdl/scaled/', import.meta.url);
const read = (name) => readFileSync(new URL(name, dir), 'utf8');
const { ir, contract } = importVerilog(read('neighbors.v'), 'gates');
const style = 'structural';
const reports = [];
for (const file of ['reverse.v', 'swapped.v']) {
  const reference = read(file);
  const { data } = await createOperations({}).operate({
    action: 'verilog',
    ir,
    options: { style, contract, verify: { reference } },
  });
  const report = data.verification;
  const proof = await proveExport(
    data,
    reference,
    process.env.SCHEMATIC_LEAN || 'lean',
    undefined,
    ir,
    contract,
  );
  assert.equal(proof.status, file === 'reverse.v' ? 'PARTIAL' : 'PROVED');
  assert.equal(proof.scope, 'diagram-export-reference');
  report.generated = proof;
  const check = () => checkBinding(data, ir, { style, contract, reference });
  await check();
  const { outputs, hashes, complete, physical, goals } = proof.certificate;
  assert.ok(goals.includes('ConePins.correct'));
  assert.ok(goals.includes('ConePins.binding'));
  assert.ok(!goals.includes('Pins.bound'));
  const proved = outputs.filter((p) => p.status === 'PROVED').length;
  assert.equal(proved, complete ? 25 : 24);
  assert.deepEqual(
    outputs.filter((p) => p.status === 'UNKNOWN').map((p) => p.name),
    complete ? [] : ['Z'],
  );
  reports.push({
    file,
    readback: report.readback.status,
    comparison: report.comparison.status,
    status: proof.status,
    proved,
    source: hashes['actual.v'],
    reference: hashes['reference.v'],
    selection: hashes['cones.json'],
    physical: hashes['physical.json'],
    pins: goals.filter((name) => name.startsWith('ConePins.') || name.startsWith('ConeBoard.')),
  });
  const original = physical[8][1];
  physical[8][1] = 'unbound';
  await assert.rejects(check(), /证书/);
  physical[8][1] = original;
  // Retain the same port set and the same count while changing which
  // observations the panel claims to have proved.
  const last = outputs.at(-1);
  [outputs[0].name, last.name] = [last.name, outputs[0].name];
  await assert.rejects(check(), /证书/);
}
console.log(JSON.stringify(reports, null, 2));
