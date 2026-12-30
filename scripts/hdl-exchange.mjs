import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  checkLogical,
  decodeJson,
  fileReference,
  projectLogical,
} from '../packages/hdl/design-exchange.js';

function read(file) {
  const info = lstatSync(file);
  if (!info.isFile() || info.size > 8 * 1024 * 1024)
    throw Error('Expected a regular file up to 8 MiB');
  return readFileSync(file);
}
function sources(ir, contract, ids) {
  return {
    'input.ir.json': read(ir),
    'interface.json': read(contract),
    'identity.json': read(ids),
  };
}
function report(bytes, logical, status) {
  const { packages, terminals, nets, proofs } = logical;
  console.log(
    JSON.stringify({
      status,
      logical: fileReference('logical.json', bytes),
      packages: packages.length,
      terminals: terminals.length,
      nets: nets.length,
      proofs: proofs.length,
    }),
  );
}
async function main(args) {
  const [first, second, third, out] = args;
  if (args.length === 2 && first === '--check') {
    const files = sources(
      ...['input.ir.json', 'interface.json', 'identity.json'].map((name) => join(second, name)),
    );
    const bytes = read(join(second, 'logical.json'));
    const { logical } = await projectLogical(files);
    checkLogical(decodeJson(bytes), logical);
    report(bytes, logical, 'BOUND');
    return;
  }
  if (args.length !== 4 || first.startsWith('--'))
    throw Error(
      'Usage: node scripts/hdl-exchange.mjs IR INTERFACE IDENTITY NEW_DIRECTORY | --check DIRECTORY',
    );
  const files = sources(first, second, third);
  const { logical } = await projectLogical(files);
  files['logical.json'] = Buffer.from(JSON.stringify(logical, null, 2) + '\n');
  mkdirSync(out);
  for (const [name, bytes] of Object.entries(files))
    writeFileSync(join(out, name), bytes, { flag: 'wx' });
  report(files['logical.json'], logical, 'EXPORTED');
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(JSON.stringify({ status: 'UNKNOWN', reason: error.message.slice(0, 800) }));
  process.exitCode = 2;
}
