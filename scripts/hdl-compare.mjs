import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { parseUniqueJson } from '../packages/core/json-text.js';
import { compareWithSat } from '../packages/equivalence/sat.js';
import { locateDifferences } from '../packages/equivalence/locations.js';
import { buildCertificate, replayCertificate } from '../packages/equivalence/certificate.js';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    sat: { type: 'boolean' },
    certificate: { type: 'boolean' },
    'left-origins': { type: 'string' },
    'right-origins': { type: 'string' },
  },
});
if (positionals.length !== 3)
  throw Error(
    'Usage: node scripts/hdl-compare.mjs [--sat] [--certificate] [--left-origins FILE] [--right-origins FILE] LEFT.json RIGHT.json NEW_DIRECTORY',
  );
const [leftFile, rightFile, out] = positionals;
function read(file) {
  const info = statSync(file);
  if (!info.isFile() || info.size > 8 * 1024 * 1024) throw Error('Expected file up to 8 MiB');
  const bytes = readFileSync(file);
  if (bytes.length > 8 * 1024 * 1024) throw Error('File too large');
  const data = parseUniqueJson(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  if (!data || typeof data !== 'object' || Array.isArray(data))
    throw Error('Expected a JSON object');
  return data;
}
function save(name, data) {
  writeFileSync(
    join(out, name),
    typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n',
    { flag: 'wx' },
  );
}
const left = read(leftFile);
const right = read(rightFile);
const origins = {};
for (const side of ['left', 'right']) {
  const file = values[side + '-origins'];
  if (file) origins[side] = read(file);
}
mkdirSync(out);
const { artifacts = {}, ...result } = compareWithSat(left, right, { enableSat: values.sat });
for (const [name, data] of Object.entries(artifacts)) save(name, data);
for (const [side, logic] of Object.entries({ left, right })) {
  save(side + '.logic.json', logic);
  if (result.status === 'FAIL') {
    const { source, locations } = locateDifferences(
      logic,
      result.counterexample.differentOutputs,
      origins[side],
    );
    save(side + '.v', source);
    result.locations ??= {};
    result.locations[side] = locations;
  }
}
if (values.certificate && result.status === 'PASS') {
  const generated = buildCertificate(left, right);
  const checked =
    generated.status === 'PASS' ? replayCertificate(left, right, generated.certificate) : generated;
  if (checked.status === 'PASS') {
    save('certificate.json', generated.certificate);
    const hashes = {};
    for (const name of ['left.logic.json', 'right.logic.json', 'certificate.json'])
      hashes[name] = createHash('sha256')
        .update(readFileSync(join(out, name)))
        .digest('hex');
    result.certificate = {
      format: generated.certificate.format,
      leaves: checked.leaves,
      depth: checked.depth,
      hashes,
    };
  } else {
    result.status = 'UNKNOWN';
    result.reason = checked.reason;
  }
}
save('result.json', result);
console.log(JSON.stringify(result));
process.exitCode = result.status === 'PASS' ? 0 : result.status === 'FAIL' ? 1 : 2;
