import { readFileSync, statSync } from 'node:fs';
import { parseUniqueJson } from '../../../packages/core/json-text.js';
import { validateSequentialIR } from '../../../packages/logic/sequential.js';
import { validateSequentialVector } from '../../../packages/logic/sequential-vector.js';

export function load(name) {
  const limit = 8 * 1024 * 1024;
  const info = statSync(name);
  if (!info.isFile() || info.size > limit) throw Error('Expected a regular file up to 8 MiB');
  const raw = readFileSync(name);
  if (raw.length > limit) throw Error('Input exceeds 8 MiB');
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw);
}

// JS preflight enforces the same electrical checks as the simulator.
// Preserve the supplied text, including whitespace, for independent parsing.
export function prepare(ir, params = '{}') {
  const value = parseUniqueJson(ir);
  const vector = value.ir_version === 'sequential-vector/1.0';
  const core = vector ? validateSequentialVector(value).core : validateSequentialIR(value);
  const parameters = parseUniqueJson(params);
  if (
    !parameters ||
    typeof parameters !== 'object' ||
    Array.isArray(parameters) ||
    Object.keys(parameters).length > 128 ||
    Object.entries(parameters).some(
      ([name, n]) =>
        !/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(name) || !Number.isInteger(n) || n < 0 || n > 65535,
    )
  )
    throw Error('Invalid parameter file');
  return {
    files: { 'sequential.json': ir, 'parameters.json': params },
    summary: {
      module: core.logic.module,
      vector,
      registers: core.registers.length,
      gates: core.logic.nodes.length,
      parameters,
    },
  };
}

export function input(args) {
  if (args[0] !== '--check' || ![2, 3].includes(args.length))
    throw Error('Expected --check sequential.json [parameters.json]');
  return prepare(load(args[1]), args.length === 3 ? load(args[2]) : '{}');
}
