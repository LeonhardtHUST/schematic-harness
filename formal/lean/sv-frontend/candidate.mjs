import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseUniqueJson } from '../../../packages/core/json-text.js';
import { readSequential } from '../../../packages/hdl/sequential.js';
import { tokenizeVerilog } from '../../../packages/hdl/read-verilog.js';
import { validateSequentialIR } from '../../../packages/logic/sequential.js';
import { validateSequentialVector } from '../../../packages/logic/sequential-vector.js';
import { parseParameters } from '../../../packages/hdl/parameters.js';

const cli = fileURLToPath(new URL('../../../scripts/hdl-sequential.mjs', import.meta.url));
function load(name) {
  const limit = 8 * 1024 * 1024;
  const stat = statSync(name);
  if (!stat.isFile() || stat.size > limit) throw Error('Expected a regular file up to 8 MiB');
  const bytes = readFileSync(name);
  if (bytes.length > limit) throw Error('Input exceeds 8 MiB');
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
}

// When an existing IR is supplied it is never replaced with a freshly
// generated graph. The trusted Lean code parses the original source bytes
// and checks the reported tokens, specialization, interfaces and every D.
export function prepare({ check, vector = false, param = [], ir }, destination) {
  if (!check?.endsWith('.sv')) throw Error('Expected --check FILE.sv');
  if (!vector && param.length) throw Error('--param requires --vector');
  const parameters = parseParameters(param);
  const source = load(check);
  const parsed = readSequential(source, { vector, parameters });
  const tokens = tokenizeVerilog(source, { sequential: true, ranges: vector, hierarchy: vector })
    .slice(0, -1)
    .map((t) => t.text);
  const overrides = Object.entries(parameters).map(([name, value]) => ({ name, value }));
  if (ir === undefined) {
    execFileSync(
      process.execPath,
      [
        cli,
        resolve(check),
        destination,
        ...(vector ? ['--vector'] : []),
        ...param.flatMap((p) => ['--param', p]),
      ],
      { timeout: 30000, encoding: 'utf8', maxBuffer: 256 * 1024 },
    );
    ir = join(destination, 'sequential.json');
  }
  const text = load(ir);
  const input = parseUniqueJson(text);
  const core = vector ? validateSequentialVector(input).core : validateSequentialIR(input);
  const params = parsed.parameters ? load(join(dirname(ir), 'parameters.json')) : '{}';
  const bindings = parseUniqueJson(params);
  return {
    files: {
      'source.sv': source,
      'hints.json': JSON.stringify({ vector, overrides, tokens }),
      'parameters.json': params,
      'sequential.json': text,
    },
    summary: {
      module: core.logic.module,
      vector,
      overrides,
      parameters: bindings,
      tokens: tokens.length,
      registers: core.registers.length,
      gates: core.logic.nodes.length,
      clock: core.clock,
      reset: core.reset,
    },
  };
}
