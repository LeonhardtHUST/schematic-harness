import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { atInterface } from '../../packages/hdl/interface.js';
import { candidate } from '../../packages/hdl/proof.js';
import { pinTable } from '../../packages/hdl/pin-table.js';
import { importVerilog } from '../../packages/hdl/import.js';
import { checkLogical, fileReference, projectLogical } from '../../packages/hdl/design-exchange.js';

const path = (file) => fileURLToPath(new URL('../../' + file, import.meta.url));
const root = path('examples/design-exchange/adder/');
const irFile = path('docs/evidence/multistage/adder/input.ir.json');
const iface = path('docs/evidence/hdl/adder/interface.json');
const names = ['input.ir.json', 'interface.json', 'identity.json'];
const sample = () =>
  Object.fromEntries(names.map((name) => [name, readFileSync(join(root, name))]));
const json = (name) => JSON.parse(readFileSync(join(root, name)));
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const encode = (value) => Buffer.from(JSON.stringify(value, null, 2) + '\n');
function changed(mutator) {
  const ir = json('input.ir.json'),
    ports = json('interface.json'),
    ids = json('identity.json');
  mutator(ir, ports, ids);
  const source = encode(ir),
    contract = encode(ports);
  ids.irSha256 = sha(source);
  ids.interfaceSha256 = sha(contract);
  return { 'input.ir.json': source, 'interface.json': contract, 'identity.json': encode(ids) };
}

test('logical exchange matches both source files and every physical pin, including the three unused gates', async () => {
  const files = sample();
  assert.deepEqual(files['input.ir.json'], readFileSync(irFile));
  assert.deepEqual(files['interface.json'], readFileSync(iface));
  const { logical, ir, exported } = await projectLogical(files);
  checkLogical(json('logical.json'), logical);
  assert.deepEqual(encode(logical), readFileSync(join(root, 'logical.json')));
  assert.equal(
    sha(encode(logical)),
    '013f4c45ebaad3d9b0147ce0a7271a1080bc6ed2fa44cd0dc518c25827a92951',
  );
  assert.deepEqual(
    [logical.packages.length, logical.terminals.length, logical.nets.length],
    [3, 42, 17],
  );
  assert.deepEqual(logical.proofs, []);
  assert.equal(exported.source, readFileSync(path('docs/evidence/hdl/adder/assign.v'), 'utf8'));
  for (const [i, pkg] of logical.packages.entries()) {
    const chip = ir.components[i];
    assert.equal(pkg.componentId, chip.id);
    assert.equal(pkg.units.length, 4);
    const pins = logical.terminals.filter((t) => t.packageId === pkg.id);
    assert.equal(pins.length, 14);
    for (const t of pins) {
      const net = logical.nets.find((n) => n.id === t.netId);
      assert.equal(t.id, pkg.id + '.' + t.pinNumber);
      assert.equal(t.visibility, 'unspecified');
      if (t.unitId === null) {
        assert.equal(net.name, chip.power_unit_connections[t.pinNumber]);
        assert.equal(t.role, t.pinNumber === '7' ? 'GND' : 'VCC');
      } else {
        const unit = pkg.units.find((u) => u.id === t.unitId);
        assert.equal(chip.package_units[unit.name][t.role], t.pinNumber);
        assert.equal(chip.terminals[t.pinNumber], net.name);
        if (unit.unused && t.role !== 'Y') assert.equal(net.kind, 'ground');
      }
    }
  }
  assert.deepEqual(
    logical.terminals.filter((t) => t.intent === 'unusedOutput').map((t) => [t.id, t.netId]),
    [
      ['pkg-3.6', 'net-15'],
      ['pkg-3.8', 'net-16'],
      ['pkg-3.11', 'net-17'],
    ],
  );
});

test('all six PDIP models export their own pinout and complete set of spare units', async () => {
  const { ir, contract } = importVerilog(
    `module parts(input wire a, input wire b, output wire p, output wire q, output wire r, output wire s, output wire t, output wire u);
nand (p, a, b);
nor (q, a, b);
not (r, a);
and (s, a, b);
or (t, a, b);
xor (u, a, b);
endmodule`,
    'packages',
  );
  const input = encode(ir),
    ports = encode(contract);
  const identity = {
    projectId: 'fixtures',
    designId: ir.document_id,
    revision: '2',
    irSha256: sha(input),
    interfaceSha256: sha(ports),
    packages: ir.components.map(({ id }) => ({
      id: 'p-' + id,
      componentId: id,
      sheetInstanceId: 'root',
      population: 'fitted',
      hiddenSupplyPins: [],
    })),
    nets: Object.keys(ir.nets).map((name, i) => ({ id: 'n-' + i, name })),
  };
  const { logical } = await projectLogical({
    'input.ir.json': input,
    'interface.json': ports,
    'identity.json': encode(identity),
  });
  assert.deepEqual(
    logical.packages.map((p) => p.partNumber),
    ['SN74HC00N', 'SN74HC02N', 'SN74HC04N', 'SN74HC08N', 'SN74HC32N', 'SN74HC86N'],
  );
  for (const pkg of logical.packages) {
    const pins = logical.terminals.filter((t) => t.packageId === pkg.id);
    assert.deepEqual(
      pins.map((t) => Number(t.pinNumber)).sort((a, b) => a - b),
      Array.from({ length: 14 }, (_, i) => i + 1),
    );
    const outputs = pins.filter((t) => t.role === 'Y');
    assert.deepEqual(
      outputs.map((t) => t.pinNumber),
      pkg.partNumber === 'SN74HC04N'
        ? ['2', '4', '6', '8', '10', '12']
        : pkg.partNumber === 'SN74HC02N'
          ? ['1', '4', '10', '13']
          : ['3', '6', '8', '11'],
    );
    assert.deepEqual(
      outputs.map((t) => t.intent),
      ['connected', ...Array(outputs.length - 1).fill('unusedOutput')],
    );
  }
});

test('explicit identities retain separate sheets, DNP packages, and hidden rails without dropping pins', async () => {
  const files = changed((ir, _ports, ids) => {
    ir.components.reverse();
    ir.nets = Object.fromEntries(Object.entries(ir.nets).reverse());
    ids.packages[1].sheetInstanceId = 'sheet-2';
    ids.packages[1].population = 'dnp';
    ids.packages[1].hiddenSupplyPins = ['7', '14'];
    ids.revision = '2';
  });
  const { logical } = await projectLogical(files);
  const original = json('logical.json');
  assert.equal(logical.packages[1].sheetInstanceId, 'sheet-2');
  assert.equal(logical.packages[1].population, 'dnp');
  assert.deepEqual(logical.nets, original.nets);
  const hidden = logical.terminals.filter((t) => t.visibility === 'hidden');
  assert.deepEqual(
    hidden.map((t) => [t.id, t.netId]),
    [
      ['pkg-2.7', 'net-7'],
      ['pkg-2.14', 'net-8'],
    ],
  );
  for (const pin of hidden) pin.visibility = 'unspecified';
  assert.deepEqual(logical.terminals, original.terminals);
  assert.deepEqual(logical.proofs, []);
});

test('power, idle output and signal roles come from physical wiring, not spelling', async () => {
  const { logical } = await projectLogical(
    changed((ir, ports, ids) => {
      // Rename unused output NC1 and take that name for the input A.
      const rename = (n) => (n === 'NC1' ? '备用 𠮷' : n === 'A' ? 'NC1' : n);
      for (const chip of ir.components)
        for (const [key, net] of Object.entries(chip.terminals)) chip.terminals[key] = rename(net);
      for (const row of ids.nets) row.name = rename(row.name);
      for (const wire of ir.observations.wires) wire.net_labels = wire.net_labels.map(rename);
      ir.nets = Object.fromEntries(Object.entries(ir.nets).map(([n, d]) => [rename(n), d]));
      ports.inputs = ports.inputs.map(rename);
    }),
  );
  assert.equal(logical.nets.find((n) => n.name === 'NC1').kind, 'input');
  assert.equal(logical.nets.find((n) => n.name === '备用 𠮷').id, 'net-15');
  assert.equal(logical.terminals.find((t) => t.id === 'pkg-1.1').intent, 'connected');
  assert.equal(logical.terminals.find((t) => t.id === 'pkg-3.6').intent, 'unusedOutput');
});

test('exchange IDs use the common ASCII grammar while display names count UTF-8 bytes', async () => {
  const display = '修订 𠮷';
  const ref = fileReference('example.json', display);
  assert.equal(ref.bytes, 11);
  assert.deepEqual(ref, fileReference('example.json', Buffer.from(display)));
  const id = 'A-9.' + '_'.repeat(124);
  const files = changed((ir, _ports, ids) => {
    ir.document_id = ids.designId = ids.projectId = ids.revision = id;
  });
  const { logical } = await projectLogical(files);
  for (const key of ['revision', 'projectId', 'designId']) {
    assert.equal(logical[key], id);
    for (const value of [
      display,
      id + 'A',
      '-test',
      'x/y',
      'R\u0000x',
      'R\ud800',
      '\udc00',
      'R\t2',
      ' A',
      'X\n',
    ]) {
      const modified = structuredClone(logical);
      modified[key] = value;
      assert.throws(() => checkLogical(modified, logical), /pattern/);
      await assert.rejects(
        projectLogical(
          changed((_ir, _ports, ids) => {
            ids[key] = value;
          }),
        ),
        /pattern/,
      );
    }
  }
});

test('stale bytes, duplicate keys, missing pins, ambiguous and unreviewed sources cannot be exchanged', async () => {
  for (const name of ['input.ir.json', 'interface.json']) {
    const files = sample();
    files[name] = Buffer.concat([files[name], Buffer.from('\r\n')]);
    await assert.rejects(projectLogical(files), /Stale/);
  }
  const repeated = sample();
  repeated['identity.json'] = Buffer.from(
    '{"revision":"1",' + repeated['identity.json'].toString().slice(1),
  );
  await assert.rejects(projectLogical(repeated), /Invalid/);
  for (const mutate of [
    (ir) => {
      ir.source.kind = 'screenshot';
    },
    (ir) => {
      ir.read_status = 'author-confirmed';
    },
    (ir) => {
      delete ir.components[0].terminals['1'];
    },
    (ir) => {
      ir.components[1].power_unit_connections['7'] = 'VCC';
    },
    (ir) => {
      ir.components[2].terminals['4'] = 'VCC';
    },
    (ir) => {
      ir.components[2].terminals['8'] = 'NC1';
    },
    (_, p) => {
      p.unused.pop();
    },
    (_, p) => {
      p.outputAliases = { SUM: 'COUT' };
    },
    (_, p, ids) => {
      ids.revision = 1;
    },
    (_, p, ids) => {
      ids.designId = 'unrelated';
    },
    (_, p, ids) => {
      ids.packages[0].id = 'pkg-2';
    },
    (_, p, ids) => {
      ids.packages[0].componentId = 'U2';
    },
    (_, p, ids) => {
      ids.packages[0].hiddenSupplyPins = ['3'];
    },
    (_, p, ids) => {
      ids.packages.pop();
    },
    (_, p, ids) => {
      ids.nets[0].id = 'net-2';
    },
    (_, p, ids) => {
      ids.nets[0].name = 'B';
    },
    (_, p, ids) => {
      ids.nets.pop();
    },
  ])
    await assert.rejects(projectLogical(changed(mutate)), String(mutate));
});

test('a syntactically plausible edit cannot change the referenced terminal, assembly or evidence', async () => {
  const { logical } = await projectLogical(sample());
  for (const mutate of [
    (s) => {
      s.revision = '2';
    },
    (s) => {
      s.source.ir.file = '../input.ir.json';
    },
    (s) => {
      s.source.ir.file = 'a\\b';
    },
    (s) => {
      s.source.ir.bytes--;
    },
    (s) => {
      s.source.ir.sha256 = '1'.repeat(64);
    },
    (s) => {
      s.packages[0].population = 'dnp';
    },
    (s) => {
      s.packages[0].units[0].unused = true;
    },
    (s) => {
      s.terminals[0].unitId = 'pkg-2.A';
    },
    (s) => {
      s.terminals[0].netId = 'net-2';
    },
    (s) => {
      s.terminals[0].pinNumber = '2';
    },
    (s) => {
      s.terminals.pop();
    },
    (s) => {
      s.terminals[1].pad = '2';
    },
    (s) => {
      s.nets[0].name = 'B';
    },
    (s) => {
      s.readback = 'verified';
    },
    (s) => {
      s.proofs.push({ status: 'verified' });
    },
  ]) {
    const data = structuredClone(logical);
    mutate(data);
    assert.throws(() => checkLogical(data, logical), String(mutate));
  }
});

function run(args, env = process.env) {
  const result = spawnSync(process.execPath, [path('scripts/hdl-exchange.mjs'), ...args], {
    encoding: 'utf8',
    timeout: 30000,
    env,
    windowsHide: true,
  });
  if (result.error) throw result.error;
  return result;
}

test('exchange CLI rechecks the package locally, rejects stale copies and never overwrites', (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'design-exchange-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const out = join(temp, 'bundle');
  const args = [irFile, iface, join(root, 'identity.json'), out];
  const exported = run(args);
  assert.equal(exported.status, 0, exported.stderr);
  assert.equal(JSON.parse(exported.stdout).status, 'EXPORTED');
  const bound = run(['--check', out]);
  assert.equal(bound.status, 0, bound.stderr);
  assert.equal(JSON.parse(bound.stdout).status, 'BOUND');
  assert.equal(JSON.parse(bound.stdout).proofs, 0);
  assert.equal(run(args).status, 2);
  const altered = json('logical.json');
  altered.terminals[0].netId = 'net-3';
  writeFileSync(join(out, 'logical.json'), encode(altered));
  const rejected = run(['--check', out]);
  assert.equal(rejected.status, 2);
  assert.equal(JSON.parse(rejected.stderr).status, 'UNKNOWN');
});

test('a caller-pinned exchange checks exact bytes and still binds every source', (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'exchange-pin-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const digest = '18b0825d44a2d9abb77383991d0dde641b90fbeb06229ae594ef1c2ea443dccc';
  const pages = path('examples/design-exchange/adder-pages/');
  const pinned = (dir, expected = digest) => run(['--check', dir, '--expect-sha256', expected]);
  const rejected = (result, reason) => {
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
    const fault = JSON.parse(result.stderr);
    assert.equal(fault.status, 'UNKNOWN');
    assert.match(fault.reason, reason);
  };
  const valid = pinned(pages);
  assert.equal(valid.status, 0, valid.stderr);
  assert.equal(JSON.parse(valid.stdout).logical.sha256, digest);
  rejected(pinned(pages, 'invalid'), /lowercase SHA-256/);

  // Same project, design and revision; new, internally consistent assembly choice.
  const ids = JSON.parse(readFileSync(join(pages, 'identity.json')));
  ids.packages[1].population = 'fitted';
  const identity = join(temp, 'identity.json');
  writeFileSync(identity, encode(ids));
  const copy = join(temp, 'changed');
  const args = [join(pages, 'input.ir.json'), join(pages, 'interface.json'), identity, copy];
  const exported = run(args);
  assert.equal(exported.status, 0, exported.stderr);
  assert.equal(run(['--check', copy]).status, 0);
  rejected(pinned(copy), /do not match the trusted SHA-256/);

  const logicalFile = join(copy, 'logical.json');
  const original = readFileSync(logicalFile, 'utf8');
  writeFileSync(logicalFile, original + '\n');
  assert.equal(run(['--check', copy]).status, 0);
  rejected(pinned(copy, sha(original)), /do not match the trusted SHA-256/);

  // Even the right pin never substitutes for checking the other three artifacts.
  writeFileSync(logicalFile, readFileSync(join(pages, 'logical.json')));
  rejected(pinned(copy), /projection or evidence differs/i);
});

test('verified projection adds exactly two receipts to the frozen adder, including the independent reference', async () => {
  const { ir, contract, exported } = await projectLogical(sample());
  const envelope = json('logical.verified.json');
  assert.deepEqual({ ...envelope, proofs: [] }, json('logical.json'));
  assert.equal(envelope.proofs.length, 2);
  const [roundtrip, pins] = envelope.proofs;
  const full = json('full-adder.receipt.json');
  const proof = json('pins.proof.json');
  for (const [entry, id, file, record, count] of [
    [roundtrip, 'adder-roundtrip', 'full-adder.receipt.json', full, 12],
    [pins, 'adder-pins', 'pins.proof.json', proof, 23],
  ]) {
    const bytes = readFileSync(join(root, file));
    assert.deepEqual(bytes, encode(record));
    assert.equal(entry.id, id);
    assert.equal(entry.kind, record.format);
    assert.equal(entry.status, 'verified');
    assert.deepEqual(entry.receipt, { file, sha256: sha(bytes), bytes: bytes.length });
    assert.deepEqual(entry.goals, record.goals);
    assert.equal(entry.goals.length, count);
    assert.deepEqual(entry.axioms, []);
    assert.deepEqual(record.axioms, []);
    assert.ok(entry.unproved.includes('pcb-realization'));
  }
  assert.equal(proof.format, 'hdl-proof/1');
  assert.equal(proof.lean, '4.8.0');
  assert.ok(proof.goals.includes('Pins.bound'));
  assert.ok(proof.goals.includes('UserCircuit.correct'));
  assert.deepEqual(roundtrip.unproved, full.unproved);
  assert.ok(pins.unproved.includes('pin-table-projection'));
  assert.equal(proof.hashes['actual.v'], full.exports['assign.v'].sha256);
  assert.equal(proof.source, exported.source);
  const reference = readFileSync(path('docs/evidence/hdl/adder/majority.v'), 'utf8');
  assert.equal(proof.reference, reference);
  const data = candidate(exported.source, atInterface(exported), reference);
  assert.deepEqual(proof.candidate, JSON.parse(data['candidate.json']));
  const physical = pinTable(ir, contract, exported.ports);
  assert.equal(physical.length, 22);
  assert.deepEqual(proof.physical, physical);
  for (const [file, body] of Object.entries({ ...data, 'physical.json': JSON.stringify(physical) }))
    assert.equal(proof.hashes[file], sha(body));
  for (const [file, digest] of Object.entries(proof.hashes)) {
    if (!file.endsWith('.lean')) continue;
    const folder = ['Encoded.lean', 'PinLogic.lean', 'PinProof.lean', 'PinAudit.lean'].includes(
      file,
    )
      ? 'physical'
      : 'frontend';
    assert.equal(digest, sha(readFileSync(path('formal/lean/' + folder + '/' + file))));
  }
});

test('the independent adder audit binds original files, the projection, pin proof and arithmetic law', () => {
  const proof = json('pins.proof.json');
  const report = JSON.parse(readFileSync(path('docs/evidence/hdl/exchange/report.json')));
  assert.equal(report.lean, proof.lean);
  assert.deepEqual(report.goals, [
    ...proof.goals,
    'Exchange.bound',
    'Exchange.binding',
    'Exchange.Original.bound',
    'Exchange.Original.binding',
    'Exchange.Original.arithmetic',
  ]);
  assert.deepEqual(report.axioms, []);
  const hashes = { ...proof.hashes };
  for (const file of [...names, 'logical.json', 'pins.proof.json'])
    hashes[file] = sha(readFileSync(join(root, file)));
  for (const module of ['Exchange', 'ExchangeAudit', 'ExchangeOriginal', 'ExchangeOriginalAudit']) {
    const file = module + '.lean';
    hashes[file] = sha(readFileSync(path('formal/lean/exchange/' + file)));
  }
  assert.deepEqual(report.hashes, hashes);
  assert.deepEqual(report.rejected, [
    'original terminal',
    'wire observation',
    'interface order',
    'population',
    'stale original file',
    'wrong carry weight',
    'weakened arithmetic',
    'swap equivalent NAND inputs',
    'carry driver',
    'idle input supply',
    'unused output intent',
    'missing pin',
    'duplicate pin',
    'net identity',
    'revision',
    'stale logical file',
    'weakened statement',
  ]);
});

test('stale inputs, edited receipts, substituted pin tables and unavailable tools fail closed', (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'exchange-replay-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const verified = 'logical.verified.json',
    pins = 'pins.proof.json';
  const failed = (pattern) => {
    const result = run(['--replay', temp], { ...process.env, PATH: '' });
    assert.equal(result.status, 2, result.stderr);
    assert.equal(result.stdout, '');
    const response = JSON.parse(result.stderr);
    assert.equal(response.status, 'UNKNOWN');
    assert.match(response.reason, pattern);
  };
  const restore = (name) => writeFileSync(join(temp, name), readFileSync(join(root, name)));
  for (const name of [...names, 'logical.json', verified, pins, 'full-adder.receipt.json'])
    restore(name);
  const alter = (name, fn) => {
    const obj = json(name);
    fn(obj);
    const data = encode(obj);
    writeFileSync(join(temp, name), data);
    return data;
  };
  alter('identity.json', (s) => {
    s.revision = '2';
  });
  failed(/Stale adder input/);
  restore('identity.json');
  for (const fn of [
    (s) => {
      s.proofs = [];
    },
    (s) => {
      s.proofs[0].goals.pop();
    },
    (s) => {
      s.proofs[1].receipt.file = 'outside.json';
    },
    (s) => {
      s.proofs[1].status = 'partial';
    },
    (s) => {
      s.proofs[1].unproved = [];
    },
  ]) {
    alter(verified, fn);
    failed(/projection or evidence/);
  }
  restore(verified);
  const bytes = alter(pins, (p) => {
    p.physical[8][1] = 'B';
    p.hashes['physical.json'] = sha(JSON.stringify(p.physical));
  });
  failed(/projection or evidence/);
  alter(verified, (s) => {
    Object.assign(s.proofs[1].receipt, { sha256: sha(bytes), bytes: bytes.length });
  });
  failed(/Pin table differs/);
  restore(pins);
  restore(verified);
  failed(/Command failed/);
});
