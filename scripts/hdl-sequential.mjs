// Development-only data conversion. Does not execute SystemVerilog or Lean.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { parseUniqueJson } from '../packages/core/json-text.js';
import { compareSequentialCuts } from '../packages/equivalence/sequential.js';
import { compareSequentialVectors } from '../packages/equivalence/sequential-vector.js';
import { emitSequential, readSequential } from '../packages/hdl/sequential.js';
import { lowerXor } from '../packages/logic/lower-xor.js';
import { runTrace, validateSequentialIR } from '../packages/logic/sequential.js';
import { runVectorTrace, validateSequentialVector } from '../packages/logic/sequential-vector.js';
import { topologicalNodes } from '../packages/logic/index.js';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    trace: { type: 'string' },
    'lower-xor': { type: 'boolean' },
    vector: { type: 'boolean' },
    against: { type: 'string' },
  },
});
const [file, dir] = positionals;
if (positionals.length !== 2 || !/(\.sv|\.json)$/.test(file))
  throw Error(
    'Usage: node scripts/hdl-sequential.mjs FILE.sv|IR.json NEW_DIRECTORY [--trace TRACE.json] [--lower-xor] [--vector [--against FILE.sv|IR.json]]',
  );
const vector = values.vector === true;
if (values.against !== undefined && !vector) throw Error('--against requires --vector');
function load(name) {
  const bytes = readFileSync(name);
  if (bytes.length > 8 * 1024 * 1024) throw Error('input exceeds 8 MiB');
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}
function read(name) {
  const input = load(name);
  if (name.endsWith('.sv')) return readSequential(input, { vector });
  if (!name.endsWith('.json')) throw Error('expected .sv or .json');
  const raw = parseUniqueJson(input);
  return { ir: vector ? validateSequentialVector(raw) : validateSequentialIR(raw) };
}
const { ir, origins } = read(file);
const core = vector ? ir.core : ir;
core.logic.nodes = topologicalNodes(core.logic);
const witness = values['lower-xor'] ? lowerXor(core.logic) : undefined;
const lowered = witness ? { ...core, logic: witness.target } : core;
const target = vector ? { ...ir, core: lowered } : lowered;
const sv = emitSequential(target);
const readback = readSequential(sv, { vector }).ir;
const compare = vector ? compareSequentialVectors : compareSequentialCuts;
const comparison = { roundTrip: compare(ir, readback) };
if (witness) comparison.lowering = compare(ir, target);
const trace = values.trace === undefined ? undefined : parseUniqueJson(load(values.trace));
if (values.against !== undefined) comparison.against = compare(ir, read(values.against).ir, trace);
for (const check of Object.values(comparison)) {
  if (check.status === 'PASS') continue;
  console.log(JSON.stringify(comparison));
  process.exit(check.status === 'FAIL' ? 1 : 2);
}
const samples = trace === undefined ? undefined : (vector ? runVectorTrace : runTrace)(ir, trace);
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
