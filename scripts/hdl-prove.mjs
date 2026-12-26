import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { parseUniqueJson } from '../packages/core/json-text.js';
import { candidate, compileProof, replayProof } from '../packages/hdl/proof.js';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    check: { type: 'boolean' },
    diagram: { type: 'string' },
    reference: { type: 'string' },
  },
});
const [file, out] = positionals;
function text(name) {
  const info = statSync(name);
  if (!info.isFile() || info.size > 32 * 1024 * 1024)
    throw Error('Expected a regular file up to 32 MiB');
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(name));
}
const read = (name) => parseUniqueJson(text(name), 1_000_000);
const options = { lean: process.env.SCHEMATIC_LEAN || 'lean' };
try {
  let record;
  if (
    values.check &&
    positionals.length === 1 &&
    values.diagram === undefined &&
    values.reference === undefined
  ) {
    record = await replayProof(read(file), options);
  } else if (!values.check && positionals.length === 2) {
    const input = candidate(
      text(file),
      values.diagram !== undefined ? read(values.diagram) : undefined,
      values.reference !== undefined ? text(values.reference) : undefined,
    );
    record = await compileProof(input, options);
    writeFileSync(out, JSON.stringify(record) + '\n', { flag: 'wx' });
  } else
    throw Error(
      'Usage: hdl-prove.mjs FILE.v NEW.proof.json [--diagram LOGIC.json] [--reference REF.v] | --check FILE.proof.json',
    );
  const scope =
    (values.check ? 'recorded-diagram' : values.diagram === undefined ? 'readback' : 'diagram') +
    '-source' +
    (record.reference ? '-reference' : '');
  console.log(
    JSON.stringify({
      status: 'PROVED',
      scope,
      goals: record.goals,
      axioms: record.axioms,
      hashes: record.hashes,
    }),
  );
} catch (error) {
  console.error(JSON.stringify({ status: 'UNKNOWN', reason: error.message.slice(0, 1200) }));
  process.exitCode = 2;
}
