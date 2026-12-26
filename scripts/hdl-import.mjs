// Parse Verilog data locally or read a previously generated Yosys netlist.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { parseUniqueJson } from '../packages/core/json-text.js';
import { prepare } from '../packages/editor/model.js';
import { compareLogic } from '../packages/equivalence/index.js';
import { buildSchematic } from '../packages/hdl/import.js';
import { readVector } from '../packages/hdl/read-vector.js';
import { readVerilog } from '../packages/hdl/read-verilog.js';
import { readYosys } from '../packages/hdl/read-yosys.js';
import { lowerXor } from '../packages/logic/lower-xor.js';

const { values, positionals: args } = parseArgs({
  allowPositionals: true,
  options: { 'lower-xor': { type: 'boolean' }, vector: { type: 'boolean' } },
});
const [file, out, mode] = args;
if (
  ![2, 3].includes(args.length) ||
  (mode !== undefined && !['gates', 'packages', 'nand'].includes(mode))
)
  throw Error(
    'Usage: node scripts/hdl-import.mjs FILE.v|YOSYS_JSON NEW_DIRECTORY [packages|gates|nand] [--vector] [--lower-xor]',
  );
const isSource = file.toLowerCase().endsWith('.v');
if (values.vector && !isSource) throw Error('--vector requires a .v source');
const text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(file));
const parsed = values.vector
  ? readVector(text)
  : isSource
    ? readVerilog(text)
    : readYosys(parseUniqueJson(text));
function requirePass(result) {
  if (result.status === 'PASS') return;
  console.log(JSON.stringify(result));
  process.exit(result.status === 'FAIL' ? 1 : 2);
}
const extra = {};
if (parsed.buses) extra['buses.json'] = parsed.buses;
if (values['lower-xor']) {
  const proof = lowerXor(parsed.logic);
  const result = compareLogic(proof.source, proof.target);
  requirePass(result);
  extra['lowering.json'] = proof;
  extra['lowering-comparison.json'] = result;
  for (const { id, wires } of proof.witness) {
    for (const wire of wires) parsed.origins[wire] = { ...parsed.origins[id], loweredFrom: id };
  }
  parsed.logic = proof.target;
}
const { ir, contract, logic, origins, comparison } = buildSchematic(
  parsed,
  mode ?? (isSource ? 'packages' : 'nand'),
);
requirePass(comparison);
const project = prepare({ ir });
mkdirSync(out);
for (const [name, data] of Object.entries({
  ...extra,
  'comparison.json': comparison,
  'logic.json': logic,
  'origins.json': origins,
  'interface.json': contract,
  'rebuilt.schematic.json': { format: 'schematic-project/1', ...project },
}))
  writeFileSync(join(out, name), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(comparison));
