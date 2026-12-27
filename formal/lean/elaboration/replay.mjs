// Only the checked-in Lean modules are compiled. The user supplies source
// and JSON data. No candidate-provided scripts, HDL or proof code are run.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parseUniqueJson } from '../../../packages/core/json-text.js';
import { compareLogic } from '../../../packages/equivalence/index.js';
import { parseParameters } from '../../../packages/hdl/parameters.js';
import { readHierarchy } from '../../../packages/hdl/read-hierarchy.js';
import { readVector } from '../../../packages/hdl/read-vector.js';
import { tokenizeVerilog } from '../../../packages/hdl/read-verilog.js';

const { values, positionals: args } = parseArgs({
  allowPositionals: true,
  options: {
    check: { type: 'boolean' },
    vector: { type: 'boolean' },
    param: { type: 'string', multiple: true },
  },
});
const single = values.check || values.vector;
if (
  values.check
    ? values.vector || args.length !== 3
    : values.param || (values.vector ? ![1, 2].includes(args.length) : args.length)
)
  throw Error(
    'Use --check FILE.v DIR TOP [--param KEY=INTEGER ...], --vector FILE.v [DIR], or no arguments',
  );

const fixtures = new URL('../../../docs/evidence/hdl/', import.meta.url);
const cli = fileURLToPath(new URL('../../../scripts/hdl-hierarchy.mjs', import.meta.url));
const cwd = mkdtempSync(join(tmpdir(), 'lean-elaboration-'));
const local = (file) => join(cwd, file);
const read = (file) => readFileSync(local(file), 'utf8');
const write = (file, data) => writeFileSync(local(file), data);
const sha = (text) => createHash('sha256').update(text).digest('hex');
const goals = [
  'Hierarchy.tailSound',
  'Hierarchy.tailComplete',
  'Hierarchy.count',
  'Hierarchy.index',
  'Hierarchy.stepSound',
  'Hierarchy.stepComplete',
  'Hierarchy.runSound',
  'Hierarchy.runComplete',
  'Hierarchy.certify',
  'Hierarchy.complete',
  'Hierarchy.unique',
  'Hierarchy.Packed.rangeAt',
  'Hierarchy.Packed.laneAt',
  'Hierarchy.Packed.bodySound',
  'Hierarchy.Packed.sound',
  'Hierarchy.Design.chain',
  'Hierarchy.Design.lexical',
  'Hierarchy.Design.expansion',
  'Hierarchy.Design.packedBits',
  'Hierarchy.Design.graph',
  'Hierarchy.Design.verified',
  'AuditDesign.binding',
];
const auditLog = goals.map((goal) => "'" + goal + "' does not depend on any axioms").join('\n');
function run(cmd, args, status = 0) {
  const child = spawnSync(
    cmd === 'lean' ? process.env.SCHEMATIC_LEAN || cmd : cmd,
    cmd === 'lean' ? ['-M', '2048', '-j', '1', ...args] : args,
    {
      cwd,
      env: { ...process.env, LEAN_PATH: cwd },
      encoding: 'utf8',
      timeout: 180000,
    },
  );
  if (child.error) throw child.error;
  const log = (child.stdout + child.stderr).replaceAll('\r\n', '\n').trim();
  assert.equal(child.status, status, log);
  return log;
}
const compile = (mod) =>
  assert.equal(run('lean', ['-s', '65536', '-o', mod + '.olean', mod + '.lean']), '');
const audit = (status = 0) => run('lean', ['-s', '65536', 'AuditDesign.lean'], status);
function load(file) {
  const stat = statSync(file);
  if (!stat.isFile() || stat.size > 8 * 1024 * 1024)
    throw Error('Expected a regular file of at most 8 MiB');
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(file));
}
function input(file, dir, top, params) {
  const source = load(file);
  const { logic, witness, scalar } =
    top === undefined
      ? readVector(source, { witness: true })
      : readHierarchy(source, { top, parameters: params, witness: true });
  let data = witness;
  if (!data) {
    const tokens = tokenizeVerilog(source, { ranges: true })
      .slice(0, -1)
      .map((t) => t.text);
    data = { version: 'hdl-vector/1', source, tokens, flat: tokens, scalar };
  }
  // The flattened stream has to be both the one checked by Lean and the
  // one that actually yielded the Logic IR in the checked directory.
  const reparsed = readVector(data.flat.join(' '), { witness: true });
  assert.deepEqual(reparsed.logic, logic);
  assert.deepEqual(reparsed.scalar, data.scalar);
  const candidate = dir ? load(join(dir, 'logic.json')) : JSON.stringify(logic);
  const record = dir && witness ? load(join(dir, 'elaboration.json')) : JSON.stringify(data);
  assert.deepEqual(parseUniqueJson(candidate), logic);
  assert.deepEqual(parseUniqueJson(record), JSON.parse(JSON.stringify(data)));
  return { source, candidate, record, data, logic };
}

function verify({ source, candidate, record, data, logic }) {
  write('source.v', source);
  write('elaboration.json', record);
  write('logic.json', candidate);
  compile('CheckDesign');
  assert.equal(audit(), auditLog);
  return {
    version: data.version,
    top: logic.module,
    ...(data.parameters && { parameters: data.parameters }),
    tokens: data.tokens.length,
    flat: data.flat.length,
    scalar: data.scalar.length,
    gates: logic.nodes.length,
    source: sha(source),
    witness: sha(record),
    logic: sha(candidate),
  };
}

function build(mode) {
  const file = new URL('elaboration/choose.v', fixtures);
  const out = 'out' + mode;
  assert.deepEqual(
    JSON.parse(
      run(process.execPath, [
        cli,
        fileURLToPath(file),
        out,
        'choose',
        'packages',
        '--param',
        'MODE=' + mode,
        '--witness',
      ]),
    ),
    { status: 'PASS', checked: 16 },
  );
  return input(file, local(out), 'choose', { MODE: mode });
}
function negative({ source, data, logic }) {
  // Compiling a new target while reusing the old IR is not allowed, even
  // when the source change only affects a comment.
  write('source.v', source + '// changed\n');
  assert.match(audit(1), /but is expected to have type\n  frozen =/);
  write('source.v', source);

  // Tamper with each interface independently. All token lists still parse.
  // Downstream certificates cannot repair failures in an earlier stage.
  const faulty = structuredClone(data);
  const changed = (list, before, after) => {
    const n = list.indexOf(before);
    assert.ok(n >= 0);
    list[n] = after;
  };
  changed(faulty.tokens, '==', '!=');
  changed(faulty.flat, '&', '^');
  changed(faulty.scalar, '&', '|');
  const bad = structuredClone(logic);
  const gate = bad.nodes.find((n) => n.op === 'and');
  gate.op = 'xor';
  write('elaboration.json', JSON.stringify(faulty));
  write('logic.json', JSON.stringify(bad));
  const refusal = run('lean', ['-s', '65536', 'CheckDesign.lean'], 1);
  for (const phrase of ['HDL.lex', 'execute frozen', 'Packed.scalarize', 'HDL.checkedTokens'])
    assert.ok(refusal.includes(phrase), refusal);
  assert.equal((refusal.match(/is false/g) ?? []).length, 4, refusal);

  const proof = read('CheckDesign.lean');
  write(
    'CheckDesign.lean',
    proof.replace(/theorem verified .*/, 'theorem verified : True := True.intro'),
  );
  write('elaboration.json', JSON.stringify(data));
  write('logic.json', JSON.stringify(logic));
  compile('CheckDesign');
  assert.match(audit(1), /wrong target: Hierarchy.Design.verified/);
  write('CheckDesign.lean', proof);
  const comparison = compareLogic(logic, bad);
  assert.equal(comparison.status, 'FAIL');
  return comparison.counterexample;
}

try {
  const version = run('lean', ['--version']);
  assert.match(version, /version 4\.8\.0,/);
  const hashes = {};
  const modules = [
    '../frontend/Lexer',
    '../frontend/Grammar',
    '../frontend/Scalar',
    '../frontend/Equations',
    '../frontend/Equivalence',
    '../frontend/Validation',
    '../frontend/ReadArtifact',
    'HierarchySyntax',
    'Parameters',
    'Elaborate',
    'Soundness',
    'Packed',
    'CheckDesign',
    'AuditDesign',
  ];
  const external = single
    ? input(resolve(args[0]), args[1] && resolve(args[1]), args[2], parseParameters(values.param))
    : undefined;
  for (const module of modules) {
    const file = basename(module) + '.lean';
    copyFileSync(new URL(module + '.lean', import.meta.url), local(file));
    hashes[file] = sha(read(file));
    if (!['CheckDesign', 'AuditDesign'].includes(module)) compile(basename(module));
  }
  let checks, counterexample;
  if (external) checks = [verify(external)];
  else {
    const a = build(0),
      b = build(1);
    const lanes = input(new URL('vector/lanes.v', fixtures));
    checks = [verify(lanes), verify(a), verify(b)];
    counterexample = negative(b);
  }
  console.log(
    JSON.stringify({ version, goals, axioms: [], checks, counterexample, hashes }, null, 2),
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
