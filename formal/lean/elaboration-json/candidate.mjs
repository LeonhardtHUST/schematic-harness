import assert from 'node:assert/strict';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { parseUniqueJson } from '../../../packages/core/json-text.js';
import { parseParameters } from '../../../packages/hdl/parameters.js';
import { readHierarchy } from '../../../packages/hdl/read-hierarchy.js';
import { load } from '../temporal-json/candidate.mjs';

export function prepare(source, top, parameters, dir, pretty = false) {
  const { logic, witness } = readHierarchy(source, { top, parameters, witness: true });
  function checked(name, value) {
    const json = pretty ? JSON.stringify(value, null, 2) + '\n' : JSON.stringify(value);
    if (!dir) return json;
    const supplied = load(join(dir, name));
    assert.deepEqual(parseUniqueJson(supplied), JSON.parse(json));
    return supplied;
  }
  return {
    files: {
      'source.v': source,
      'elaboration.json': checked('elaboration.json', witness),
      'logic.json': checked('logic.json', logic),
    },
    summary: {
      module: logic.module,
      parameters: witness.parameters,
      tokens: witness.tokens.length,
      flat: witness.flat.length,
      scalar: witness.scalar.length,
      gates: logic.nodes.length,
    },
  };
}

export function input(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      check: { type: 'boolean' },
      param: { type: 'string', multiple: true },
    },
  });
  if (!values.check || positionals.length !== 3 || !positionals[1])
    throw Error('Expected --check FILE.v DIR TOP [--param NAME=INTEGER ...]');
  const [file, dir, top] = positionals;
  return prepare(load(file), top, parseParameters(values.param), dir);
}
