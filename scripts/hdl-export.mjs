// Emit data only. Running HDL or proof tools is a separate, explicit action.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { readVector } from '../packages/hdl/read-vector.js';
import { emitVerilog } from '../packages/hdl/index.js';
import { compareLogic } from '../packages/equivalence/index.js';
import { createOperations } from '../packages/protocol/operations.js';
import { parseUniqueJson } from '../packages/core/json-text.js';

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { 'vector-source': { type: 'string' } },
});
const [irFile, interfaceFile, out] = positionals;
if (positionals.length !== 3)
  throw Error(
    'Usage: node scripts/hdl-export.mjs INPUT_JSON interface.json NEW_DIRECTORY [--vector-source FILE.v]',
  );
const read = (file) =>
  parseUniqueJson(new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(file)));
// Use the same review checks and operation as the workbench.
const input = read(irFile);
const ir = input.format === 'schematic-project/1' ? input.ir : input;
const original =
  values['vector-source'] === undefined
    ? null
    : readVector(
        new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(values['vector-source'])),
      );
const contract = read(interfaceFile);
const { operate } = createOperations({});
const outputs = new Map();
for (const style of ['assign', 'structural']) {
  const result = await operate({ action: 'verilog', ir, options: { contract, style } });
  if (!result.ok) throw Error(result.error.code + ' ' + result.error.message);
  if (original) {
    const { logic, origins, source_execution } = result.data;
    if (original.logic.module !== logic.module) throw Error('Vector module mismatch');
    const comparison = compareLogic(original.logic, logic);
    if (comparison.status !== 'PASS')
      throw Error('Vector source mismatch: ' + JSON.stringify(comparison));
    outputs.set(style, {
      ...emitVerilog(logic, { style, buses: original.buses }),
      logic,
      origins,
      source_execution,
    });
  } else outputs.set(style, result.data);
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
