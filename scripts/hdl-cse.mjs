import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseUniqueJson } from '../packages/core/json-text.js';
import { compareLogic } from '../packages/equivalence/index.js';
import { compareSequentialCuts } from '../packages/equivalence/sequential.js';
import { emitVerilog } from '../packages/hdl/index.js';
import { readVerilog, tokenizeVerilog } from '../packages/hdl/read-verilog.js';
import { emitSequential, readSequential } from '../packages/hdl/sequential.js';
import {
  eliminateCommonExpressions,
  eliminateSequential,
  matchReadback,
} from '../packages/logic/cse.js';
import {
  identifierLimit,
  ScheduleBudgetError,
  sourceLimit,
  witnessLimit,
  witnessTokens,
} from '../packages/logic/schedule.js';

const [, , file, out] = process.argv;
if (process.argv.length !== 4 || !/\.s?v$/.test(file))
  throw Error('Usage: node scripts/hdl-cse.mjs FILE.v|FILE.sv NEW_DIRECTORY');
const sequential = file.endsWith('.sv');
const logic = (graph) => (sequential ? graph.logic : graph);
const parse = (text) => (sequential ? readSequential(text).ir : readVerilog(text).logic);

function emit(graph) {
  if (sequential) return emitSequential(graph);
  const buses = Object.fromEntries(
    graph.ports.map(({ name, direction }) => [
      name,
      { left: null, right: null, width: 1, direction, bits: [{ name, index: null }] },
    ]),
  );
  return emitVerilog(graph, { style: 'structural', buses }).source;
}
function run() {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > sourceLimit)
    throw new ScheduleBudgetError('Expected regular source file up to 1 MiB');
  const bytes = readFileSync(file);
  if (bytes.length > sourceLimit) throw new ScheduleBudgetError('Source too long');
  const input = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  if (tokenizeVerilog(input, { sequential }).some((t) => t.text.length > identifierLimit))
    throw new ScheduleBudgetError('Identifier too long');
  const graph = parse(input);
  const { source, target, aliases } = sequential
    ? eliminateSequential(graph)
    : eliminateCommonExpressions(graph);
  const check = (candidate) => {
    const result = (sequential ? compareSequentialCuts : compareLogic)(source, candidate);
    if (result.status !== 'PASS') {
      console.log(JSON.stringify(result));
      process.exit(result.status === 'FAIL' ? 1 : 2);
    }
    return result;
  };
  const reduced = check(target);
  const hdl = emit(target);
  if (Buffer.byteLength(hdl) > sourceLimit) throw new ScheduleBudgetError('Emitted file too large');
  const readback = parse(hdl);
  const output = check(readback);
  const names = matchReadback(logic(target), logic(readback));
  const files = [[sequential ? 'optimized.sv' : 'structural.v', hdl]];
  let size = Buffer.byteLength(hdl);
  for (const [name, value] of Object.entries({
    'cse.json': { source, target, aliases, names, readback },
    'comparison.json': { reduced, output },
  })) {
    const text = JSON.stringify(value, null, 2) + '\n';
    size += Buffer.byteLength(text);
    if (size > witnessLimit) throw new ScheduleBudgetError('CSE bundle exceeds 8 MiB');
    parseUniqueJson(text, witnessTokens);
    files.push([name, text]);
  }
  mkdirSync(out);
  for (const [name, text] of files) writeFileSync(join(out, name), text, { flag: 'wx' });
  console.log(JSON.stringify({ status: 'PASS', checked: output.checked, removed: aliases.length }));
}
try {
  run();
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
