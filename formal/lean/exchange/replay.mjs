import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkLogical, decodeJson, projectLogical } from '../../../packages/hdl/design-exchange.js';
import { atInterface } from '../../../packages/hdl/interface.js';
import { pinTable } from '../../../packages/hdl/pin-table.js';
import { candidate, compileProof } from '../../../packages/hdl/proof.js';

const read = (name) => readFileSync(new URL(name, import.meta.url));
const sample = (name) => read('../../../examples/design-exchange/adder/' + name);
const sources = Object.fromEntries(
  ['input.ir.json', 'interface.json', 'identity.json'].map((name) => [name, sample(name)]),
);
const evidence = (name) => read('../../../docs/evidence/' + name);
const sha = (value) => createHash('sha256').update(value).digest('hex');
assert.deepEqual(sources['input.ir.json'], evidence('multistage/adder/input.ir.json'));
assert.deepEqual(sources['interface.json'], evidence('hdl/adder/interface.json'));
const { logical, ir, contract, exported } = await projectLogical(sources);
const bytes = sample('logical.json');
checkLogical(decodeJson(bytes), logical);
assert.equal(sha(bytes), '013f4c45ebaad3d9b0147ce0a7271a1080bc6ed2fa44cd0dc518c25827a92951');
assert.deepEqual(Buffer.from(exported.source), evidence('hdl/adder/assign.v'));
const reviewed = evidence('hdl/adder/majority.v');
assert.equal(sha(reviewed), 'a43e60e8f1b4d61790692a59a712f6d8b8d806ab1ed8fefb75b36070b8ad3d41');
const reference = reviewed.toString('utf8');
const files = candidate(exported.source, atInterface(exported), reference);
const physical = pinTable(ir, contract, exported.ports);
const targets = {
  Exchange: ['Exchange.bound', 'Exchange.binding'],
  ExchangeOriginal: [
    'Exchange.Original.bound',
    'Exchange.Original.binding',
    'Exchange.Original.arithmetic',
  ],
};
const goals = Object.values(targets).flat();
const templates = Object.fromEntries(
  Object.keys(targets)
    .flatMap((name) => [name + '.lean', name + 'Audit.lean'])
    .map((file) => [file, read(file)]),
);
const rejected = [];

async function audit(dir, exec) {
  const save = (name, data) => writeFileSync(join(dir, name), data);
  const lean = (...args) => exec(['-s', '65536', '-j', '1', '-M', '1536', ...args]);
  async function reject(label, file, reason) {
    await assert.rejects(lean(file), (error) => {
      assert.equal(error.code, 1);
      const log = error.stdout + error.stderr;
      assert.match(log, reason);
      return true;
    });
    rejected.push(label);
  }
  for (const [name, text] of Object.entries({ ...sources, ...templates })) save(name, text);
  save('logical.json', bytes);
  const build = async (name) => assert.equal(await lean('-o', name + '.olean', name + '.lean'), '');
  for (const [name, theorems] of Object.entries(targets)) {
    await build(name);
    assert.equal(
      await lean(name + 'Audit.lean'),
      theorems.map((goal) => "'" + goal + "' does not depend on any axioms").join('\n'),
    );
  }

  // Each original is changed on its own while the verified pin table is fixed.
  for (const [label, file, before, after, reason] of [
    [
      'original terminal',
      'input.ir.json',
      '"1": "A"',
      '"1": "B"',
      /agrees \(schematic .+ = true\s+is false/,
    ],
    [
      'wire observation',
      'input.ir.json',
      '"U1.1"',
      '"U1.2"',
      /agrees \(schematic .+ = true\s+is false/,
    ],
    [
      'interface order',
      'interface.json',
      '"SUM", "COUT"',
      '"COUT", "SUM"',
      /agrees \(contract .+ = true\s+is false/,
    ],
    ['population', 'identity.json', '"fitted"', '"dnp"', /spells identity .+ = true\s+is false/],
  ]) {
    const raw = sources[file].toString('utf8');
    assert.ok(raw.includes(before));
    save(file, raw.replace(before, after));
    await reject(label, 'ExchangeOriginal.lean', reason);
    if (file === 'identity.json')
      await reject(
        'stale original file',
        'ExchangeOriginalAudit.lean',
        /expected to have type\s+files =/,
      );
    save(file, sources[file]);
  }

  const original = templates['ExchangeOriginal.lean'].toString('utf8');
  save('ExchangeOriginal.lean', original.replace('2 * (v "COUT")', '3 * (v "COUT")'));
  await reject(
    'wrong carry weight',
    'ExchangeOriginal.lean',
    /type mismatch\s+Exchange\.Original\.arithmeticBits[^]*3 \* \(run .* "COUT"\)/,
  );
  save(
    'ExchangeOriginal.lean',
    original.replace(
      /theorem arithmetic :[^]*?(?=end Exchange.Original)/,
      'theorem arithmetic : True := True.intro\n',
    ),
  );
  await build('ExchangeOriginal');
  await reject(
    'weakened arithmetic',
    'ExchangeOriginalAudit.lean',
    /error: wrong target: Exchange\.Original\.arithmetic/,
  );

  // Change only the handoff file. Neither JS nor an external HDL tool
  // preprocesses the controls before the kernel checks the projection.
  for (const [label, edit] of [
    [
      'swap equivalent NAND inputs',
      ({ terminals: t }) => {
        [t[0].netId, t[1].netId] = [t[1].netId, t[0].netId];
      },
    ],
    [
      'carry driver',
      ({ terminals: t }) => {
        t.find((p) => p.id === 'pkg-3.2').netId = 'net-3';
      },
    ],
    [
      'idle input supply',
      ({ terminals: t }) => {
        t.find((p) => p.id === 'pkg-3.4').netId = 'net-8';
      },
    ],
    [
      'unused output intent',
      ({ terminals: t }) => {
        t.find((p) => p.id === 'pkg-3.6').intent = 'connected';
      },
    ],
    ['missing pin', ({ terminals: t }) => t.pop()],
    [
      'duplicate pin',
      ({ terminals: t }) => {
        t[0] = t[1];
      },
    ],
    [
      'net identity',
      ({ nets: n }) => {
        n[0].id = 'net-99';
      },
    ],
    [
      'revision',
      (s) => {
        s.revision = '2';
      },
    ],
  ]) {
    const altered = structuredClone(logical);
    edit(altered);
    assert.notDeepEqual(altered, logical);
    save('logical.json', JSON.stringify(altered, null, 2) + '\n');
    await reject(
      label,
      'Exchange.lean',
      /error: tactic 'decide' proved that the proposition\s+matchesText .* = true\s+is false/,
    );
  }
  // Check the compiled theorem against the files on disk and the
  // independently specified target even when the names are unchanged.
  await reject('stale logical file', 'ExchangeAudit.lean', /expected to have type\s+logical =/);
  save('logical.json', bytes);
  const altered = templates['Exchange.lean']
    .toString('utf8')
    .replace(/theorem bound :[^]*?(?=end Exchange)/, 'theorem bound : True := True.intro\n');
  assert.ok(altered.includes('theorem bound : True'));
  save('Exchange.lean', altered);
  await build('Exchange');
  await reject('weakened statement', 'ExchangeAudit.lean', /error: wrong target: Exchange.bound/);
}

const proof = await compileProof(files, { physical }, audit);
const saved = sample('pins.proof.json');
assert.deepEqual(proof, decodeJson(saved));
const hashes = { ...proof.hashes };
for (const [name, value] of Object.entries({
  ...sources,
  ...templates,
  'logical.json': bytes,
  'pins.proof.json': saved,
}))
  hashes[name] = sha(value);
console.log(
  JSON.stringify(
    { lean: proof.lean, goals: [...proof.goals, ...goals], axioms: proof.axioms, hashes, rejected },
    null,
    2,
  ),
);
