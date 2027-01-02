import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkLogical,
  decodeJson,
  fileReference,
  projectLogical,
} from '../packages/hdl/design-exchange.js';
import { atInterface } from '../packages/hdl/interface.js';
import { pinTable } from '../packages/hdl/pin-table.js';
import { candidate, compileProof } from '../packages/hdl/proof.js';

const inputNames = ['input.ir.json', 'interface.json', 'identity.json'];
const full = 'full-adder.receipt.json';
const pins = 'pins.proof.json';
const verified = 'logical.verified.json';
const json = (value) => Buffer.from(JSON.stringify(value, null, 2) + '\n');
const local = (file) => fileURLToPath(new URL('../' + file, import.meta.url));

function read(file) {
  const info = lstatSync(file);
  if (!info.isFile() || info.size > 8 * 1024 * 1024)
    throw Error('Expected a regular file up to 8 MiB');
  return readFileSync(file);
}
function save(dir, files) {
  mkdirSync(dir);
  for (const [name, bytes] of Object.entries(files))
    writeFileSync(join(dir, name), bytes, { flag: 'wx' });
}
function report(files, name, status) {
  const { packages, terminals, nets, proofs } = decodeJson(files[name]);
  console.log(
    JSON.stringify({
      status,
      logical: fileReference(name, files[name]),
      packages: packages.length,
      terminals: terminals.length,
      nets: nets.length,
      proofs: proofs.length,
    }),
  );
}

// Read only fixed names. A receipt is never a source of paths, commands or Lean code.
function withReceipts(logical, files) {
  const replay = decodeJson(files[full]),
    proof = decodeJson(files[pins]);
  assert.equal(replay.format, 'hdl-adder-replay/1');
  assert.equal(replay.status, 'PROVED');
  assert.equal(proof.format, 'hdl-proof/1');
  assert.ok(proof.goals.includes('Pins.bound'));
  assert.deepEqual(replay.axioms, []);
  assert.deepEqual(proof.axioms, []);
  for (const [kind, name] of [
    ['ir', 'input.ir.json'],
    ['interface', 'interface.json'],
  ])
    assert.deepEqual({ file: name, ...replay.inputs[name] }, logical.source[kind]);
  assert.equal(replay.exports['assign.v'].sha256, proof.hashes['actual.v']);
  function summary(id, file, record, unproved) {
    return {
      id,
      kind: record.format,
      status: 'verified',
      receipt: fileReference(file, files[file]),
      goals: record.goals,
      axioms: record.axioms,
      unproved,
    };
  }
  return {
    ...logical,
    proofs: [
      summary('adder-roundtrip', full, replay, replay.unproved),
      summary('adder-pins', pins, proof, [
        'schematic-json-decoding',
        'pin-table-projection',
        'device-model-fidelity',
        'pcb-realization',
        'timing',
        'analog-behavior',
      ]),
    ],
  };
}

async function adder(dir, replay) {
  if (!replay && existsSync(dir)) throw Error('Expected a new directory');
  const files = {
    'input.ir.json': read(local('docs/evidence/multistage/adder/input.ir.json')),
    'interface.json': read(local('docs/evidence/hdl/adder/interface.json')),
    'identity.json': read(local('examples/design-exchange/adder/identity.json')),
  };
  const { logical, ir, contract, exported } = await projectLogical(files);
  files['logical.json'] = json(logical);
  assert.equal(
    fileReference('logical.json', files['logical.json']).sha256,
    '013f4c45ebaad3d9b0147ce0a7271a1080bc6ed2fa44cd0dc518c25827a92951',
    'Expected the frozen revision of the three-package adder',
  );
  const physical = pinTable(ir, contract, exported.ports);
  const reference = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
    read(local('docs/evidence/hdl/adder/majority.v')),
  );
  assert.equal(
    fileReference('majority.v', reference).sha256,
    'a43e60e8f1b4d61790692a59a712f6d8b8d806ab1ed8fefb75b36070b8ad3d41',
    'Expected the reviewed full-adder specification',
  );
  const data = candidate(exported.source, atInterface(exported), reference);
  if (replay) {
    for (const [name, bytes] of Object.entries(files))
      assert.ok(bytes.equals(read(join(dir, name))), 'Stale adder input: ' + name);
    const recorded = { [full]: read(join(dir, full)), [pins]: read(join(dir, pins)) };
    checkLogical(decodeJson(read(join(dir, verified))), withReceipts(logical, recorded));
    const proof = decodeJson(recorded[pins]);
    assert.equal(proof.source, exported.source);
    assert.equal(proof.reference, reference);
    assert.deepEqual(proof.candidate, JSON.parse(data['candidate.json']));
    assert.deepEqual(proof.physical, physical, 'Pin table differs from the original diagram');
  }
  // Rebuild from the original diagram and independent specification even if
  // every supplied digest agrees. Never execute an artifact from the package.
  files[full] = execFileSync(
    process.execPath,
    [local('formal/lean/replay.mjs'), '--full', '--json'],
    {
      windowsHide: true,
      timeout: 600_000,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  files[pins] = json(await compileProof(data, { physical }));
  const result = withReceipts(logical, files);
  files[verified] = json(result);
  checkLogical(decodeJson(files[verified]), result);
  if (replay) {
    for (const [name, bytes] of Object.entries(files))
      assert.ok(bytes.equals(read(join(dir, name))), 'Cold replay differs: ' + name);
  } else save(dir, files);
  report(files, verified, 'PROVED');
}

async function main(args) {
  const [first, second, third, out] = args;
  const expectedSha256 =
    args.length === 4 && first === '--check' && third === '--expect-sha256' ? out : null;
  if (expectedSha256 !== null && !/^[0-9a-f]{64}$/.test(expectedSha256))
    throw Error('Expected a 64-character lowercase SHA-256 digest');
  if (
    (expectedSha256 !== null || args.length === 2) &&
    ['--replay', '--check'].includes(first) &&
    !lstatSync(second).isDirectory()
  )
    throw Error('Expected a local package directory');
  if (args.length === 2 && ['--prove-adder', '--replay'].includes(first))
    return adder(second, first === '--replay');
  if (first === '--check' && (args.length === 2 || expectedSha256 !== null)) {
    const files = Object.fromEntries(
      [...inputNames, 'logical.json'].map((name) => [name, read(join(second, name))]),
    );
    if (
      expectedSha256 !== null &&
      fileReference('logical.json', files['logical.json']).sha256 !== expectedSha256
    )
      throw Error('logical.json bytes do not match the trusted SHA-256 pin');
    const { logical } = await projectLogical(files);
    checkLogical(decodeJson(files['logical.json']), logical);
    report(files, 'logical.json', 'BOUND');
    return;
  }
  if (args.length !== 4 || first.startsWith('--'))
    throw Error(
      'Usage: node scripts/hdl-exchange.mjs IR INTERFACE IDENTITY NEW_DIRECTORY | --check DIRECTORY [--expect-sha256 HEX] | --prove-adder NEW_DIRECTORY | --replay DIRECTORY',
    );
  const files = {
    'input.ir.json': read(first),
    'interface.json': read(second),
    'identity.json': read(third),
  };
  const { logical } = await projectLogical(files);
  files['logical.json'] = json(logical);
  save(out, files);
  report(files, 'logical.json', 'EXPORTED');
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(JSON.stringify({ status: 'UNKNOWN', reason: error.message.slice(0, 800) }));
  process.exitCode = 2;
}
