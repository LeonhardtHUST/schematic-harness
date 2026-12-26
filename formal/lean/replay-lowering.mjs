// Trusted code comes from this checkout. Only fixed .v fixtures enter the CLI.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseUniqueJson } from '../../packages/core/json-text.js';
import { compareLogic } from '../../packages/equivalence/index.js';
import { readVector } from '../../packages/hdl/read-vector.js';
import { readVerilog } from '../../packages/hdl/read-verilog.js';
import { validateLogicIR } from '../../packages/logic/index.js';
import { checkPackage } from '../../packages/logic-devices/index.js';

const verify = process.argv[2] === '--verify';
const single = process.argv[2] === '--check';
assert.ok(
  single
    ? process.argv.length === 5
    : verify
      ? process.argv.length === 4
      : process.argv.length <= 3,
  'Usage: node formal/lean/replay-lowering.mjs [NEW_DIRECTORY | --verify DIRECTORY | --check FILE.v IMPORT_DIRECTORY]',
);
const save = !verify && !single && process.argv[2] && resolve(process.argv[2]);
const dir = save || mkdtempSync(join(tmpdir(), 'lean-lowering-'));
if (save) mkdirSync(save);
const local = (...p) => join(dir, ...p);
const read = (...p) => new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(local(...p)));
const json = (...p) => parseUniqueJson(read(...p));
const files = {};
function record(path) {
  const digest = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
  files[path] = digest(local(path));
  // Only compare known files to a fresh build. Never execute code, follow a
  // filename from the bundle's manifest or import its precompiled objects.
  if (verify)
    assert.equal(digest(join(process.argv[3], path)), files[path], 'changed file: ' + path);
}
function run(command, args, status = 0) {
  const r = spawnSync(command, args, {
    cwd: dir,
    env: { ...process.env, LEAN_PATH: dir },
    timeout: 180000,
    encoding: 'utf8',
  });
  if (r.error) throw r.error;
  const log = (r.stdout + r.stderr).replaceAll('\r\n', '\n').trim();
  assert.equal(r.status, status, log);
  return log;
}
const rules = ['Lowering.fourNand', 'Lowering.expandCorrect', 'Lowering.lowerCorrect'];
const concrete = ['Check.matchesRule', 'Check.preserves'];
const audit = [rules[2], ...concrete, 'AuditLowering.binding'];
function prove(name, goals) {
  const log = run('lean', ['-o', name + '.olean', name + '.lean']);
  assert.equal(log, goals.map((g) => "'" + g + "' does not depend on any axioms").join('\n'));
}
function reject(name, expected) {
  const log = run('lean', [name + '.lean'], 1);
  assert.ok(log.includes(expected), log);
  console.log('Rejected:', expected);
}

function stageData(src, dst) {
  const info = statSync(src);
  assert.ok(info.isFile() && info.size <= 8 * 1024 * 1024, 'expected a data file up to 8 MiB');
  const bytes = readFileSync(src);
  new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  writeFileSync(local(dst), bytes, { flag: 'wx' });
}

function check(name, count, rows) {
  const input = name + '.v';
  stageData(
    single
      ? process.argv[3]
      : new URL('../../docs/evidence/hdl/examples/' + input, import.meta.url),
    input,
  );
  record(input);
  if (single) mkdirSync(local(name));
  else {
    const cli = fileURLToPath(new URL('../../scripts/hdl-import.mjs', import.meta.url));
    run(process.execPath, [cli, input, name, 'packages', '--lower-xor']);
  }
  for (const file of [
    'lowering',
    'lowering-comparison',
    'logic',
    'origins',
    'comparison',
    'interface',
    'rebuilt.schematic',
  ]) {
    const dest = name + '/' + file + '.json';
    if (single) stageData(join(process.argv[4], file + '.json'), dest);
    record(dest);
  }
  const { source, target, witness } = json(name, 'lowering.json');
  const text = read(input);
  const vector = single && existsSync(join(process.argv[4], 'buses.json'));
  const parsed = vector ? readVector(text) : readVerilog(text);
  if (vector) {
    stageData(join(process.argv[4], 'buses.json'), name + '/buses.json');
    record(name + '/buses.json');
    assert.deepEqual(parsed.buses, json(name, 'buses.json'));
  }
  assert.deepEqual(validateLogicIR(source), parsed.logic);
  count ??= source.nodes.filter((n) => n.op === 'xor').length;
  rows ??= 2 ** source.ports.filter((p) => p.direction === 'input').length;
  assert.deepEqual(validateLogicIR(target), json(name, 'logic.json'));
  assert.equal(witness.length, count);
  for (const { id, wires } of witness) {
    for (const wire of wires) {
      assert.ok(typeof wire === 'string' && !Object.hasOwn(parsed.origins, wire));
      Object.defineProperty(parsed.origins, wire, {
        enumerable: true,
        value: { ...parsed.origins[id], loweredFrom: id },
      });
    }
  }
  assert.deepEqual(json(name, 'origins.json'), parsed.origins);
  const { format, ir } = json(name, 'rebuilt.schematic.json');
  assert.equal(format, 'schematic-project/1');
  assert.equal(ir.document_id, source.module);
  const rebuilt = checkPackage(ir, json(name, 'interface.json'));
  const expected = { status: 'PASS', checked: rows };
  assert.equal(rebuilt.logic.module, source.module);
  assert.deepEqual(compareLogic(source, target), expected);
  assert.deepEqual(compareLogic(target, rebuilt.logic), expected);
  assert.deepEqual(compareLogic(source, rebuilt.logic), expected);
  assert.deepEqual(json(name, 'lowering-comparison.json'), expected);
  assert.deepEqual(json(name, 'comparison.json'), expected);
  copyFileSync(local(name, 'lowering.json'), local('witness.json'));
  prove('VerifyLowering', concrete);
  prove('AuditLowering', audit);
  console.log(name, 'PASS', count, 'XORs,', rows, 'rows,', files[name + '/lowering.json']);
}

function negatives() {
  const sample = json('half', 'lowering.json');
  const changed = structuredClone(sample);
  changed.target.nodes[2].args[0] = 'A';
  const result = compareLogic(changed.source, changed.target);
  assert.equal(result.status, 'FAIL');
  assert.deepEqual(result.counterexample.differentOutputs, ['SUM']);
  writeFileSync(local('witness.json'), JSON.stringify(changed));
  reject('AuditLowering', 'but is expected to have type\n  frozen =');
  reject(
    'VerifyLowering',
    "tactic 'decide' proved that the proposition\n  actual.snd = lower actual.fst\nis false",
  );

  // The normalized gate lists are unchanged. A stale proof must still fail
  // when the two output bindings change in tandem in both graphs.
  const swapped = structuredClone(sample);
  for (const graph of [swapped.source, swapped.target]) {
    const [sum, carry] = graph.ports.filter((p) => p.direction === 'output');
    [sum.source, carry.source] = [carry.source, sum.source];
  }
  assert.equal(compareLogic(sample.source, swapped.source).status, 'FAIL');
  assert.equal(compareLogic(swapped.source, swapped.target).status, 'PASS');
  writeFileSync(local('witness.json'), JSON.stringify(swapped, null, 2) + '\n');
  reject('AuditLowering', 'but is expected to have type\n  frozen =');
  const collision = structuredClone(sample);
  collision.witness[0].wires[0] = 'A';
  writeFileSync(local('witness.json'), JSON.stringify(collision));
  reject('VerifyLowering', 'witness: temporary wire collision');

  copyFileSync(local('half', 'lowering.json'), local('witness.json'));
  const proof = read('VerifyLowering.lean');
  try {
    const fake = proof.replace(
      /theorem preserves[^]*?(?=#print axioms)/,
      'theorem preserves : True := True.intro\n\n',
    );
    assert.notEqual(fake, proof);
    writeFileSync(local('VerifyLowering.lean'), fake);
    prove('VerifyLowering', concrete);
    reject('AuditLowering', 'wrong target: Check.preserves');
  } finally {
    writeFileSync(local('VerifyLowering.lean'), proof);
  }
  prove('VerifyLowering', concrete);
  prove('AuditLowering', audit);
  return result.counterexample;
}

try {
  for (const name of [
    'lean-toolchain',
    'Lowering.lean',
    'GateDecoder.lean',
    'VerifyLowering.lean',
    'AuditLowering.lean',
  ]) {
    copyFileSync(new URL(name, import.meta.url), local(name));
    record(name);
  }
  const version = run('lean', ['--version']);
  assert.match(version, /version 4\.8\.0,/);
  prove('Lowering', rules);
  prove('GateDecoder', []);
  if (single) check('design');
  else
    for (const args of [
      ['mux', 0, 8],
      ['decode3', 0, 8],
      ['mixed', 1, 8],
      ['add4', 8, 512],
      ['half', 1, 4],
    ])
      check(...args);
  const counterexample = single ? undefined : negatives();
  const report = {
    version,
    goals: [...rules, ...concrete, audit.at(-1)],
    axioms: [],
    counterexample,
    files,
  };
  if (save)
    writeFileSync(local('report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  if (verify)
    assert.deepEqual(
      parseUniqueJson(readFileSync(join(process.argv[3], 'report.json'), 'utf8')),
      report,
    );
  console.log('PASS', version, report.goals);
  if (single) console.log(JSON.stringify(report, null, 2));
} finally {
  if (!save) rmSync(dir, { recursive: true, force: true });
}
