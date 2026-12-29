import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { parseUniqueJson } from '../packages/core/json-text.js';
import { candidate } from '../packages/hdl/proof.js';
import { proveCones, replayCones } from '../packages/hdl/proof-cones.js';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    check: { type: 'boolean' },
    diagram: { type: 'string' },
    physical: { type: 'string' },
    reference: { type: 'string' },
    output: { type: 'string', multiple: true },
    'initial-ms': { type: 'string' },
  },
});
const [input, out] = positionals;
function text(path) {
  const info = statSync(path);
  if (!info.isFile() || info.size > 32 * 1024 * 1024)
    throw Error('Expected a regular file up to 32 MiB');
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(path));
}
const read = (path) => parseUniqueJson(text(path), 1_000_000);
const options = { lean: process.env.SCHEMATIC_LEAN || 'lean', outputs: values.output };
if (values['initial-ms'] !== undefined) options.initialMs = Number(values['initial-ms']);
try {
  let result;
  if (
    values.check &&
    positionals.length === 1 &&
    values.reference === undefined &&
    values.physical === undefined &&
    values.diagram === undefined
  ) {
    result = await replayCones(read(input), options);
  } else if (!values.check && positionals.length === 2) {
    result = await proveCones(
      candidate(
        text(input),
        values.diagram === undefined ? undefined : read(values.diagram),
        values.reference === undefined ? undefined : text(values.reference),
      ),
      { ...options, physical: values.physical === undefined ? undefined : read(values.physical) },
    );
    if (result.status === 'PROVED' || result.status === 'PARTIAL')
      writeFileSync(out, JSON.stringify(result.certificate) + '\n', { flag: 'wx' });
  } else
    throw Error(
      'Usage: hdl-prove-cones.mjs FILE.v NEW.json [--diagram LOGIC.json] [--physical PINS.json] [--reference REF.v] [--output NAME] [--initial-ms N] | --check FILE.json [--output NAME] [--initial-ms N]',
    );
  const { status, reason, certificate } = result;
  console.log(
    JSON.stringify({
      status,
      reason,
      counterexample: result.counterexample,
      complete: !!certificate?.complete,
      outputs: certificate?.outputs ?? result.outputs,
      goals: certificate?.goals,
      axioms: certificate?.axioms,
      hashes: certificate?.hashes,
    }),
  );
  if (status !== 'PROVED' && !(values.output && reason === 'OUTPUT_SUBSET')) process.exitCode = 2;
} catch (error) {
  console.error(
    JSON.stringify({
      status: 'UNKNOWN',
      reason: error.message.slice(0, 1200),
      counterexample: error.counterexample,
    }),
  );
  process.exitCode = 2;
}
