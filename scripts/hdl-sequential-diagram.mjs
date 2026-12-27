// Convert one validated sequential cut to an editable drawing, or check an
// edited project against the same cut. No HDL programs are executed here.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { parseUniqueJson } from '../packages/core/json-text.js';
import { prepare } from '../packages/editor/model.js';
import {
  mapSequentialDiagram,
  checkSequentialDiagram,
} from '../packages/hdl/sequential-diagram.js';
import { renderSchematic } from '../packages/render/index.js';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { from: { type: 'string' } },
});
const [file, dir, mode] = positionals;
if (
  positionals.length < 2 ||
  positionals.length > 3 ||
  (mode !== undefined && values.from !== undefined)
)
  throw Error(
    'Usage: node scripts/hdl-sequential-diagram.mjs IR.json NEW_DIRECTORY [gates|packages|--from PROJECT.schematic.json]',
  );

function read(path) {
  const raw = readFileSync(path);
  if (raw.length > 8 * 1024 * 1024) throw Error('input exceeds 8 MiB');
  return parseUniqueJson(new TextDecoder('utf-8', { fatal: true }).decode(raw));
}
const target = read(file);
const source =
  values.from === undefined
    ? { format: 'schematic-project/1', ir: mapSequentialDiagram(target, { mode }) }
    : read(values.from);
if (source.format !== 'schematic-project/1') throw Error('expected schematic-project/1');
const { readback, bank, bits, unused } = checkSequentialDiagram(target, source.ir);
const { ir, layout } = prepare(source);
const { svg } = renderSchematic(ir, { backend: 'svg', layout });
const files = { 'diagram.svg': svg };
for (const [name, data] of Object.entries({
  'rebuilt.schematic': { format: source.format, ir, layout },
  readback,
  registers: bank,
  'register-map': { bits, unused },
}))
  files[name + '.json'] = JSON.stringify(data, null, 2) + '\n';
for (const [name, text] of Object.entries(files))
  if (Buffer.byteLength(text) > 8 * 1024 * 1024) throw Error(name + ' exceeds 8 MiB');
mkdirSync(dir);
for (const [name, text] of Object.entries(files))
  writeFileSync(join(dir, name), text, { flag: 'wx' });
console.log(
  JSON.stringify({
    status: 'PASS',
    module: bank.module,
    registers: bits.length,
    components: ir.components.length,
  }),
);
