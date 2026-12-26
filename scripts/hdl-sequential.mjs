// Development-only data conversion. Does not execute SystemVerilog or Lean.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { parseUniqueJson } from '../packages/core/json-text.js';
import { compareSequentialCuts } from '../packages/equivalence/sequential.js';
import { emitSequential, readSequential } from '../packages/hdl/sequential.js';
import { lowerXor } from '../packages/logic/lower-xor.js';
import { runTrace, validateSequentialIR } from '../packages/logic/sequential.js';
import { topologicalNodes } from '../packages/logic/index.js';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    trace: { type: 'string' },
    'lower-xor': { type: 'boolean' },
  },
});
const [file, dir] = positionals;
if (positionals.length !== 2 || !/(\.sv|\.json)$/.test(file))
  throw Error(
    'Usage: node scripts/hdl-sequential.mjs FILE.sv|IR.json NEW_DIRECTORY [--trace TRACE.json] [--lower-xor]',
  );
function load(name) {
  const bytes = readFileSync(name);
  if (bytes.length > 8 * 1024 * 1024) throw Error('input exceeds 8 MiB');
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}
const input = load(file);
const { ir, origins } = file.endsWith('.sv')
  ? readSequential(input)
  : { ir: validateSequentialIR(parseUniqueJson(input)) };
ir.logic.nodes = topologicalNodes(ir.logic);
const witness = values['lower-xor'] ? lowerXor(ir.logic) : undefined;
const target = witness ? { ...ir, logic: witness.target } : ir;
const sv = emitSequential(target);
const readback = readSequential(sv).ir;
const comparison = { roundTrip: compareSequentialCuts(ir, readback) };
if (witness) comparison.lowering = compareSequentialCuts(ir, target);
for (const check of Object.values(comparison)) {
  if (check.status === 'PASS') continue;
  console.log(JSON.stringify(comparison));
  process.exit(check.status === 'FAIL' ? 1 : 2);
}
const samples =
  values.trace === undefined ? undefined : runTrace(ir, parseUniqueJson(load(values.trace)));
const files = new Map([['emitted.sv', sv]]);
for (const [name, value] of Object.entries({
  'sequential.json': ir,
  'origins.json': origins,
  'lowering.json': witness,
  'readback.json': readback,
  'comparison.json': comparison,
  'samples.json': samples,
}))
  if (value !== undefined) {
    const text = JSON.stringify(value, null, 2) + '\n';
    if (Buffer.byteLength(text) > 8 * 1024 * 1024) throw Error(name + ' exceeds 8 MiB');
    files.set(name, text);
  }
mkdirSync(dir);
for (const [name, text] of files) writeFileSync(join(dir, name), text, { flag: 'wx' });
console.log(JSON.stringify(comparison));
