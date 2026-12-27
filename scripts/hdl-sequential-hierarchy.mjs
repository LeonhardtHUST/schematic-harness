import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { parseParameters } from '../packages/hdl/parameters.js';
import { readSequentialHierarchy } from '../packages/hdl/sequential-hierarchy.js';
import { emitSequential } from '../packages/hdl/sequential.js';

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { param: { type: 'string', multiple: true } },
});
const [file, dir, top] = positionals;
if (positionals.length !== 3 || !file.endsWith('.sv'))
  throw Error('Usage: node scripts/hdl-sequential-hierarchy.mjs FILE.sv NEW_DIR TOP [--param W=2]');
const raw = readFileSync(file);
if (raw.length > 8 * 1024 * 1024) throw Error('source exceeds 8 MiB');
const source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw);
const { ir, instances, parameters } = readSequentialHierarchy(source, {
  top,
  parameters: parseParameters(values.param),
});
const files = { 'emitted.sv': emitSequential(ir) };
for (const [name, value] of Object.entries({ sequential: ir, instances, parameters }))
  files[name + '.json'] = JSON.stringify(value, null, 2) + '\n';
for (const [name, text] of Object.entries(files))
  if (Buffer.byteLength(text) > 8 * 1024 * 1024) throw Error(name + ' exceeds 8 MiB');
mkdirSync(dir);
for (const [name, text] of Object.entries(files))
  writeFileSync(join(dir, name), text, { flag: 'wx' });
console.log(
  JSON.stringify({
    top,
    parameters,
    instances: instances.length,
    registers: ir.core.registers.length,
  }),
);
