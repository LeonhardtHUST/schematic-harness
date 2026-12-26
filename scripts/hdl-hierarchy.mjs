// Specialize a hierarchy and re-extract both exports from the editable diagram.
// No external HDL code or tool is executed by this command.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { prepare } from '../packages/editor/model.js';
import { compareLogic } from '../packages/equivalence/index.js';
import { buildSchematic } from '../packages/hdl/import.js';
import { emitVerilog } from '../packages/hdl/index.js';
import { readHierarchy } from '../packages/hdl/read-hierarchy.js';
import { readVector } from '../packages/hdl/read-vector.js';
import { createOperations } from '../packages/protocol/operations.js';
import { parseParameters } from '../packages/hdl/parameters.js';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { param: { type: 'string', multiple: true }, witness: { type: 'boolean' } },
});
const [file, out, top, mode = 'packages'] = positionals;
if (![3, 4].includes(positionals.length) || !['gates', 'packages'].includes(mode))
  throw Error(
    'Usage: node scripts/hdl-hierarchy.mjs FILE.v NEW_DIRECTORY TOP [gates|packages] [--param NAME=INTEGER ...] [--witness]',
  );
const parameters = parseParameters(values.param);
const source = new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(file));
const parsed = readHierarchy(source, { top, parameters, witness: values.witness });

function requirePass(result) {
  if (result.status === 'PASS') return;
  console.log(JSON.stringify(result));
  process.exit(result.status === 'FAIL' ? 1 : 2);
}
const { ir, contract, comparison } = buildSchematic(parsed, mode);
requirePass(comparison);
const files = {
  'instances.json': parsed.instances,
  ...(parsed.witness && { 'elaboration.json': parsed.witness }),
  ...(parsed.generate && { 'generate.json': parsed.generate }),
  'buses.json': parsed.buses,
  'logic.json': parsed.logic,
  'origins.json': parsed.origins,
  'comparison.json': comparison,
  'interface.json': contract,
  'rebuilt.schematic.json': { format: 'schematic-project/1', ...prepare({ ir }) },
};
const { operate } = createOperations({});
for (const style of ['assign', 'structural']) {
  const result = await operate({ action: 'verilog', ir, options: { contract, style } });
  if (!result.ok) throw Error(result.error.code + ' ' + result.error.message);
  if (result.data.source_execution !== 'not-executed') throw Error('Unexpected operation result');
  const { source, ...map } = emitVerilog(result.data.logic, { style, buses: parsed.buses });
  requirePass(compareLogic(parsed.logic, readVector(source).logic));
  files[style + '.v'] = source;
  files[style + '.map.json'] = map;
  files['pins.json'] = result.data.origins;
}
mkdirSync(out);
for (const [name, value] of Object.entries(files)) {
  const data = typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n';
  writeFileSync(join(out, name), data, { flag: 'wx' });
}
console.log(JSON.stringify(comparison));
