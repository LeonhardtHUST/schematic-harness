// Replay archived host downloads. Neither host nor HDL is executed here.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseUniqueJson } from '../../../packages/core/json-text.js';
import { compareLogic } from '../../../packages/equivalence/index.js';
import { importVerilog } from '../../../packages/hdl/import.js';
import { readVerilog } from '../../../packages/hdl/read-verilog.js';

const root = new URL('../../../docs/evidence/hdl/', import.meta.url);
const hashes = {};
const sha = (data) => createHash('sha256').update(data).digest('hex');
function read(path) {
  const bytes = readFileSync(new URL(path, root));
  hashes[path] = sha(bytes);
  const text = bytes.toString('utf8');
  assert.equal(sha(text), hashes[path]);
  return text;
}
function host(name, source, rows, mode) {
  const receipt = read(name + '/result.json');
  const record = parseUniqueJson(receipt);
  const raw = { receipt, source: read(source) };
  assert.equal(sha(raw.source), record.source, name + ' source digest');
  if (mode) {
    const { ir } = importVerilog(raw.source, mode);
    assert.equal(sha(JSON.stringify(ir)), record.ir, name + ' IR digest');
    assert.equal(record.savedRevision, 2);
    assert.equal(record.conflict, 'REVISION_CONFLICT');
    assert.equal(record.pulledRevision, 3);
    if (mode === 'packages')
      assert.deepEqual(
        ir.components.map((c) => c.value),
        ['SN74HC00N', 'SN74HC00N'],
      );
  }
  const item = { raw, source: readVerilog(raw.source).logic };
  const phases = name === 'siyuan' ? ['before', 'after'] : [undefined];
  assert.equal(record.exports.length, phases.length * 2);
  for (const style of ['assign', 'structural']) {
    raw[style] = read(name + '/' + (name === 'siyuan' ? 'after-' : '') + style + '.v');
    for (const phase of phases) {
      const matches = record.exports.filter((e) => e.phase === phase && e.style === style);
      assert.equal(matches.length, 1);
      const [entry] = matches;
      assert.equal(sha(raw[style]), entry.sha256, name + ' ' + style + ' digest');
      assert.equal(entry.status, 'PASS');
      assert.equal(entry.checked, rows);
    }
    item[style] = readVerilog(raw[style]).logic;
    assert.deepEqual(compareLogic(item.source, item[style]), { status: 'PASS', checked: rows });
  }
  return item;
}

const graphs = {
  dsh: host('dsh', 'examples/half.v', 4, 'gates'),
  nand: host('dsh/nand', 'dsh/half-nand.v', 4, 'packages'),
  siyuan: host('siyuan', 'examples/mixed.v', 8),
};
for (const stage of ['source', 'assign', 'structural'])
  assert.deepEqual(compareLogic(graphs.dsh.source, graphs.nand[stage]), {
    status: 'PASS',
    checked: 4,
  });
const goals = ['half', 'nand', 'mixed'].flatMap((n) =>
  ['Input', 'Assign', 'Structural'].map((style) => 'Hosts.' + n + style + 'Correct'),
);
goals.push('AuditHosts.binding');
const axioms = goals.map((name) => "'" + name + "' does not depend on any axioms").join('\n');
const cwd = mkdtempSync(join(tmpdir(), 'lean-hosts-'));
const save = (name, text) => writeFileSync(join(cwd, name), text);
const witness = (data) => save('hosts.json', JSON.stringify(data));
function lean(args, status = 0) {
  const r = spawnSync('lean', args, {
    cwd,
    env: { ...process.env, LEAN_PATH: cwd },
    encoding: 'utf8',
    timeout: 180000,
  });
  if (r.error) throw r.error;
  const log = (r.stdout + r.stderr).replaceAll('\r\n', '\n').trim();
  assert.equal(r.status, status, log);
  return log;
}
function compile(name) {
  return lean(['-o', name + '.olean', name + '.lean']);
}
function inject(item, style, search, replacement, port) {
  const text = item.raw[style].replace(search, replacement);
  assert.notEqual(sha(text), sha(item.raw[style]));
  item.raw[style] = text;
  item[style] = readVerilog(text).logic;
  const r = compareLogic(item.source, item[style]);
  assert.equal(r.status, 'FAIL');
  assert.deepEqual(r.counterexample.differentOutputs, [port]);
  return r.counterexample;
}
try {
  const version = lean(['--version']);
  assert.match(version, /version 4\.8\.0,/);
  for (const path of ['../Lowering.lean', '../GateDecoder.lean', 'Hosts.lean', 'AuditHosts.lean']) {
    const file = path.split('/').at(-1);
    copyFileSync(new URL(path, import.meta.url), join(cwd, file));
    hashes[file] = sha(readFileSync(join(cwd, file)));
  }
  witness(graphs);
  compile('Lowering');
  assert.equal(compile('GateDecoder'), '');
  assert.equal(compile('Hosts'), '');
  assert.equal(compile('AuditHosts'), axioms);

  // Mutate the text without changing any graph. Reusing the original
  // compiled proof must fail at the exact artifact binding.
  const stale = structuredClone(graphs);
  stale.dsh.raw.structural += '// changed\n';
  witness(stale);
  assert.match(lean(['AuditHosts.lean'], 1), /but is expected to have type\n  frozen =/);
  const metadata = structuredClone(graphs);
  const receipt = parseUniqueJson(metadata.nand.raw.receipt);
  receipt.pulledRevision++;
  metadata.nand.raw.receipt = JSON.stringify(receipt, null, 2) + '\n';
  witness(metadata);
  assert.match(lean(['AuditHosts.lean'], 1), /but is expected to have type\n  frozen =/);

  // Independently exercise semantic rejection beyond the receipt digest check.
  const bad = structuredClone(graphs);
  const dsh = inject(bad.dsh, 'assign', 'SUM = G1', 'SUM = G2', 'SUM');
  const nand = inject(bad.nand, 'structural', 'U2_A, U1_A, U1_A', 'U2_A, U1_A, A', 'COUT');
  const siyuan = inject(bad.siyuan, 'structural', 'G5, G3, G4', 'G5, G3, C', 'Y');
  witness(bad);
  const errors = lean(['Hosts.lean'], 1);
  const failures = new Set([...errors.matchAll(/⊢ (?:half|mixed) (\w+) /g)].map((m) => m[1]));
  assert.deepEqual(failures, new Set(['halfAssign', 'nandStructural', 'mixedStructural']), errors);
  assert.match(errors, /⊢ half halfAssign false true init/);
  assert.match(errors, /⊢ half nandStructural false false init/);
  assert.match(errors, /⊢ mixed mixedStructural false false true init/);

  // A vacuous replacement compiles but must fail independent type auditing.
  witness(graphs);
  const proof = readFileSync(join(cwd, 'Hosts.lean'), 'utf8');
  const fake = proof.replace(
    /theorem halfAssignCorrect[^]*?(?=theorem halfStructuralCorrect)/,
    'theorem halfAssignCorrect : True := True.intro\n\n',
  );
  assert.notEqual(fake, proof);
  save('Hosts.lean', fake);
  assert.equal(compile('Hosts'), '');
  assert.match(lean(['AuditHosts.lean'], 1), /wrong target: Hosts.halfAssignCorrect/);
  save('Hosts.lean', proof);
  assert.equal(compile('Hosts'), '');
  assert.equal(compile('AuditHosts'), axioms);
  console.log(
    JSON.stringify(
      { version, goals, axioms: [], counterexamples: { dsh, nand, siyuan }, hashes },
      null,
      2,
    ),
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
