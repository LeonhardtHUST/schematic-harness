import { closeSync, fstatSync, mkdirSync, openSync, readSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseUniqueJson } from '../packages/core/json-text.js';
import { compareLogic } from '../packages/equivalence/index.js';
import { emitVerilog } from '../packages/hdl/index.js';
import { readVerilog, tokenizeVerilog } from '../packages/hdl/read-verilog.js';
import {
  ScheduleBudgetError,
  checkScheduleBudget,
  emissionSchedule,
  identifierLimit,
  optimizeLogic,
  sourceLimit,
  witnessLimit,
  witnessTokens,
} from '../packages/logic/schedule.js';

if (process.argv.length !== 4)
  throw Error('Usage: node scripts/hdl-optimize.mjs FILE.v NEW_DIRECTORY');
const [, , file, dir] = process.argv;

function inputText() {
  const fd = openSync(file, 'r');
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > sourceLimit)
      throw new ScheduleBudgetError('Expected regular Verilog input up to 1 MiB');
    const bytes = Buffer.alloc(sourceLimit + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const n = readSync(fd, bytes, offset, bytes.length - offset, null);
      if (n === 0) break;
      offset += n;
    }
    if (offset > sourceLimit) throw new ScheduleBudgetError('Verilog input exceeds 1 MiB');
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, offset));
  } finally {
    closeSync(fd);
  }
}

function optimize() {
  const text = inputText();
  // Check even aliases which disappear in readVerilog. Tokenizing first
  // excludes comments and does not yet substitute long wire names.
  if (tokenizeVerilog(text).some((t) => t.text.length > identifierLimit))
    throw new ScheduleBudgetError('Schedule identifier too long');
  const { logic } = readVerilog(text);
  checkScheduleBudget(logic);
  const { original, fusion, lowering, pre, mid } = optimizeLogic(logic);
  const check = (candidate) => {
    const result = compareLogic(original, candidate);
    if (result.status !== 'PASS') {
      console.log(JSON.stringify(result));
      process.exit(result.status === 'FAIL' ? 1 : 2);
    }
    return result;
  };
  const fused = check(fusion.target);
  const lowered = check(lowering.target);
  // Use the packed-port API's scalar case to retain positional port order.
  const buses = Object.fromEntries(
    original.ports.map(({ name, direction }) => [
      name,
      { left: null, right: null, width: 1, direction, bits: [{ name, index: null }] },
    ]),
  );
  const emitted = emitVerilog(lowering.target, { style: 'structural', buses });
  const hdlBytes = Buffer.byteLength(emitted.source);
  if (hdlBytes > sourceLimit) throw new ScheduleBudgetError('Verilog output exceeds 1 MiB');
  const readback = readVerilog(emitted.source).logic;
  const output = check(readback);
  const emission = emissionSchedule(lowering.target, emitted, readback);
  const schedule = { original, pre, mid, ...emission };
  const comparison = { fused, lowered, output };
  // Check all serialized witnesses against the replay reader's limits before
  // creating the directory. Include the HDL file in the aggregate limit.
  let written = hdlBytes;
  const files = Object.entries({ fusion, lowering, schedule, comparison }).map(([name, data]) => {
    const json = JSON.stringify(data, null, 2) + '\n';
    written += Buffer.byteLength(json);
    if (written > witnessLimit) throw new ScheduleBudgetError('Schedule bundle exceeds 8 MiB');
    parseUniqueJson(json, witnessTokens);
    return [name + '.json', json];
  });
  mkdirSync(dir);
  for (const [name, data] of files) writeFileSync(join(dir, name), data, { flag: 'wx' });
  writeFileSync(join(dir, 'structural.v'), emitted.source, { flag: 'wx' });
  console.log(
    JSON.stringify({
      ...output,
      swaps: [pre.length, mid.length, emission.post.length],
      fused: fusion.witness.length,
      xor: lowering.witness.length,
      omitted: emission.dead.length,
    }),
  );
}

try {
  optimize();
} catch (error) {
  if (!(error instanceof ScheduleBudgetError)) throw error;
  console.log(
    JSON.stringify({
      status: 'UNKNOWN',
      checked: 0,
      reason: 'BUDGET_EXCEEDED',
      detail: error.message,
    }),
  );
  process.exitCode = 2;
}
