// Input is data from write_json. This command never runs a Verilog frontend.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseUniqueJson } from '../packages/core/json-text.js';
import { prepare } from '../packages/editor/model.js';
import { readYosys } from '../packages/hdl/read-yosys.js';
import { mapNand } from '../packages/logic-devices/map-nand.js';

const [file, out] = process.argv.slice(2);
if (process.argv.length !== 4)
  throw Error('Usage: node scripts/hdl-import.mjs YOSYS_JSON NEW_DIRECTORY');
const text = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(file));
const { logic, origins } = readYosys(parseUniqueJson(text));
const { ir, contract } = mapNand(logic);
const project = prepare({ ir });
mkdirSync(out);
for (const [name, data] of Object.entries({
  'logic.json': logic,
  'origins.json': origins,
  'interface.json': contract,
  'rebuilt.schematic.json': { format: 'schematic-project/1', ...project },
}))
  writeFileSync(join(out, name), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
