import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseUniqueJson } from '../../../packages/core/json-text.js';
import { parseParameters } from '../../../packages/hdl/parameters.js';
import { tokenizeVerilog } from '../../../packages/hdl/read-verilog.js';
import { readSequentialHierarchy } from '../../../packages/hdl/sequential-hierarchy.js';
import { readSequential } from '../../../packages/hdl/sequential.js';
import { validateSequentialVector } from '../../../packages/logic/sequential-vector.js';

const cli = fileURLToPath(
  new URL('../../../scripts/hdl-sequential-hierarchy.mjs', import.meta.url),
);
function read(path) {
  const stat = statSync(path);
  const limit = 8 * 1024 * 1024;
  if (!stat.isFile() || stat.size > limit) throw Error('Expected a regular file up to 8 MiB');
  const buf = readFileSync(path);
  if (buf.length > limit) throw Error('Input exceeds 8 MiB');
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf);
}

export function prepare({ check, top, param = [], ir, emitted }, dest) {
  if (!check?.endsWith('.sv') || !top) throw Error('Expected --check FILE.sv TOP');
  const parameters = parseParameters(param);
  const source = read(check);
  const tokens = tokenizeVerilog(source, { hierarchy: true, sequential: true, ranges: true })
    .slice(0, -1)
    .map((t) => t.text);
  if (tokens.some((t) => t.length > 256)) throw Error('Token exceeds 256 characters');
  const overrides = Object.entries(parameters).map(([name, value]) => ({ name, value }));
  if (ir === undefined) {
    execFileSync(
      process.execPath,
      [cli, resolve(check), dest, top, ...param.flatMap((p) => ['--param', p])],
      { timeout: 30000, maxBuffer: 256 * 1024 },
    );
    ir = join(dest, 'sequential.json');
  } else {
    // Keep the same syntax and resource checks when proving a saved IR.
    // Only the supplied files are passed to Lean as the candidate.
    readSequentialHierarchy(source, { top, parameters });
  }
  const text = read(ir);
  const { core } = validateSequentialVector(parseUniqueJson(text));
  const ps = read(join(dirname(ir), 'parameters.json'));
  const instances = read(join(dirname(ir), 'instances.json'));
  const paths = parseUniqueJson(instances).map((i) => i.path);
  const flat = emitted === undefined ? undefined : read(emitted);
  if (flat !== undefined) readSequential(flat, { vector: true });
  return {
    files: {
      'source.sv': source,
      'hints.json': JSON.stringify({ top, overrides, tokens }),
      'parameters.json': ps,
      'instances.json': instances,
      'sequential.json': text,
      ...(flat === undefined ? {} : { 'emitted.sv': flat }),
    },
    summary: {
      module: core.logic.module,
      overrides,
      parameters: parseUniqueJson(ps),
      paths,
      tokens: tokens.length,
      registers: core.registers.length,
      gates: core.logic.nodes.length,
      clock: core.clock,
      reset: core.reset,
    },
  };
}
