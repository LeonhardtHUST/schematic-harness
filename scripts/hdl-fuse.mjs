import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compareLogic } from '../packages/equivalence/index.js';
import { emitVerilog } from '../packages/hdl/index.js';
import { readVerilog } from '../packages/hdl/read-verilog.js';
import { fuseAndNot } from '../packages/logic/fusion.js';

if (process.argv.length !== 4) throw Error('Usage: node scripts/hdl-fuse.mjs FILE.v NEW_DIRECTORY');
const [, , file, dir] = process.argv;
const text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(file));
const { logic } = readVerilog(text);
const fusion = fuseAndNot(logic);
const comparison = compareLogic(logic, fusion.target);
if (comparison.status !== 'PASS') {
  console.log(JSON.stringify(comparison));
  process.exit(comparison.status === 'FAIL' ? 1 : 2);
}

const { source } = emitVerilog(fusion.target, { style: 'structural' });
const readback = compareLogic(logic, readVerilog(source).logic);
if (readback.status !== 'PASS') throw Error('HDL readback: ' + JSON.stringify(readback));
mkdirSync(dir);
for (const [name, data] of Object.entries({ fusion, logic: fusion.target, comparison }))
  writeFileSync(join(dir, name + '.json'), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
writeFileSync(join(dir, 'structural.v'), source, { flag: 'wx' });
console.log(JSON.stringify({ ...comparison, fused: fusion.witness.length }));
