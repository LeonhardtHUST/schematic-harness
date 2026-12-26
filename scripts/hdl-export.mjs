// Emit data only. Running HDL or proof tools is a separate, explicit action.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createOperations } from '../packages/protocol/operations.js';
import { parseUniqueJson } from '../packages/core/json-text.js';

const [irFile, interfaceFile, out] = process.argv.slice(2);
if (process.argv.length !== 5)
  throw Error('Usage: node scripts/hdl-export.mjs input.ir.json interface.json NEW_DIRECTORY');
const read = (file) =>
  parseUniqueJson(new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(file)));
// Use the same review checks and operation as the workbench.
const ir = read(irFile);
const contract = read(interfaceFile);
const { operate } = createOperations({});
const outputs = new Map();
for (const style of ['assign', 'structural']) {
  const result = await operate({ action: 'verilog', ir, options: { contract, style } });
  if (!result.ok) throw Error(result.error.code + ' ' + result.error.message);
  outputs.set(style, result.data);
}
mkdirSync(out);
function save(name, data) {
  const content = typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n';
  writeFileSync(join(out, name), content, { flag: 'wx' });
}
for (const [style, { source, logic, origins, source_execution, ...mapping }] of outputs) {
  if (source_execution !== 'not-executed') throw Error('Unexpected operation result');
  if (style === 'assign') {
    save('logic.json', logic);
    save('origins.json', origins);
  }
  save(style + '.v', source);
  save(style + '.map.json', mapping);
}
