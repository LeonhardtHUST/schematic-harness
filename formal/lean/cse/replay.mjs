import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseUniqueJson } from '../../../packages/core/json-text.js';
import { compareLogic } from '../../../packages/equivalence/index.js';
import { compareSequentialCuts } from '../../../packages/equivalence/sequential.js';
import { readVerilog } from '../../../packages/hdl/read-verilog.js';
import { readSequential } from '../../../packages/hdl/sequential.js';
import { runTrace } from '../../../packages/logic/sequential.js';
import {
  checkScheduleBudget,
  sourceLimit,
  witnessLimit,
  witnessTokens,
} from '../../../packages/logic/schedule.js';

const [, , flag, input, directory] = process.argv;
const single = flag === '--check';
assert.ok(
  single ? process.argv.length === 5 && /\.s?v$/.test(input) : process.argv.length === 2,
  'Usage: node formal/lean/cse/replay.mjs [--check FILE.sv|FILE.v DIRECTORY]',
);
const rules = [
  'CSE.commute',
  'CSE.value',
  'CSE.simulation',
  'CSE.preserves',
  'CSE.traces',
  'VerifyCSE.legal',
  'VerifyCSE.bound',
  'VerifyCSE.equivalent',
  'AuditCSE.binding',
];
const spec = ['Shared.interfaceOrder', 'Shared.covered', 'Shared.steps', 'Shared.traces'];
const example = fileURLToPath(new URL('../../../docs/evidence/hdl/cse/shared.sv', import.meta.url));
const cli = fileURLToPath(new URL('../../../scripts/hdl-cse.mjs', import.meta.url));
const cwd = mkdtempSync(join(tmpdir(), 'lean-cse-'));
const local = (file) => join(cwd, file);
const save = (file, data) => writeFileSync(local(file), data);
const hashes = {};
function read(path, file, limit) {
  const info = lstatSync(path);
  assert.ok(info.isFile() && info.size <= limit, 'expected regular file within size limit');
  const bytes = readFileSync(path);
  assert.ok(bytes.length <= limit);
  hashes[file] = createHash('sha256').update(bytes).digest('hex');
  save(file, bytes);
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
}
function run(command, args, status = 0) {
  const r = spawnSync(command, args, {
    cwd,
    env: { ...process.env, LEAN_PATH: cwd },
    timeout: 180000,
    encoding: 'utf8',
  });
  if (r.error) throw r.error;
  const log = (r.stdout + r.stderr).replaceAll('\r\n', '\n').trim();
  assert.equal(r.status, status, log);
  return log;
}
function prove(module, goals = []) {
  const log = run('lean', ['-o', module + '.olean', module + '.lean']);
  assert.equal(log, goals.map((name) => "'" + name + "' does not depend on any axioms").join('\n'));
}
function reject(module, pattern) {
  assert.match(run('lean', [module + '.lean'], 1), pattern);
}

function load(file, folder) {
  const seq = file.endsWith('.sv');
  const sourceText = read(file, 'source.hdl', sourceLimit);
  const outputText = read(
    join(folder, seq ? 'optimized.sv' : 'structural.v'),
    'output.hdl',
    sourceLimit,
  );
  const data = read(join(folder, 'cse.json'), 'cse.json', witnessLimit);
  const comparison = read(join(folder, 'comparison.json'), 'comparison.json', witnessLimit);
  assert.ok(
    Buffer.byteLength(outputText) + Buffer.byteLength(data) + Buffer.byteLength(comparison) <=
      witnessLimit,
  );
  const parsed = parseUniqueJson(data, witnessTokens);
  const { source, target, aliases, names, readback } = parsed;
  assert.deepEqual(parsed, {
    source,
    target,
    aliases: aliases.map(({ removed, kept }) => ({ removed, kept })),
    names: names.map(({ emitted, kept }) => ({ emitted, kept })),
    readback,
  });
  const graph = (ir) => (seq ? ir.logic : ir);
  const parse = (text) => {
    const model = seq ? readSequential(text).ir : readVerilog(text).logic;
    checkScheduleBudget(graph(model), true);
    return model;
  };
  assert.deepEqual(source, parse(sourceText.replace(/^\uFEFF/, '')));
  assert.deepEqual(readback, parse(outputText));
  const compare = seq ? compareSequentialCuts : compareLogic;
  const reduced = compare(source, target),
    output = compare(source, readback);
  checkScheduleBudget(graph(target), true);
  assert.equal(reduced.status, 'PASS');
  assert.equal(output.status, 'PASS');
  assert.deepEqual(parseUniqueJson(comparison, witnessTokens), { reduced, output });
  assert.equal(
    names.length,
    graph(target).nodes.length,
    'proof requires a readback for every retained gate',
  );
  const counts = {
    rows: output.checked,
    source: graph(source).nodes.length,
    target: graph(target).nodes.length,
    removed: aliases.length,
  };
  assert.equal(counts.source, counts.target + counts.removed);
  return { parsed, data, sourceText, outputText, counts };
}

function negatives({ parsed, data, sourceText, outputText }) {
  function write(record) {
    save('cse.json', JSON.stringify(record));
  }
  const wrong = structuredClone(parsed);
  wrong.aliases.find((a) => a.removed === 'bx_copy').kept = 'ax';
  write(wrong);
  reject('VerifyCSE', /valid inputs roots redirect source actual.fst = true\nis false/);

  const crossed = structuredClone(parsed);
  const hdl = outputText.replace('b <= _seq1;', 'b <= _seq0;');
  crossed.readback = readSequential(hdl).ir;
  const diff = compareSequentialCuts(parsed.source, crossed.readback);
  assert.equal(diff.status, 'FAIL');
  assert.deepEqual(diff.counterexample.differentOutputs, [diff.stateDrivers.b]);
  const pulse = {
    initial: { a: 1, b: 0 },
    events: [
      { event: 'assert', inputs: { rst_n: 0, c: 0 } },
      { event: 'edge', inputs: { rst_n: 1, c: 0 } },
    ],
  };
  const expected = runTrace(parsed.source, pulse);
  const actual = runTrace(crossed.readback, pulse);
  assert.deepEqual(expected[0], actual[0]);
  assert.equal(expected[1].outputs.last, 1);
  assert.equal(actual[1].outputs.last, 0);
  save('output.hdl', hdl);
  write(crossed);
  reject('VerifyCSE', /actual.snd = List.map redirect roots\nis false/);

  save('cse.json', data);
  save('output.hdl', outputText + '// stale\n');
  reject('AuditCSE', /but is expected to have type\n  frozen =/);
  save('output.hdl', outputText);
  const original = readFileSync(local('VerifyCSE.lean'), 'utf8');
  const fake = original.replace(
    /theorem equivalent[^]*?(?=end VerifyCSE)/,
    'theorem equivalent : True := True.intro\n\n',
  );
  assert.notEqual(fake, original);
  save('VerifyCSE.lean', fake);
  prove('VerifyCSE');
  reject('AuditCSE', /wrong target: VerifyCSE.equivalent/);
  save('VerifyCSE.lean', original);

  // A shared defect survives reduction and readback. Re-run the entire CLI
  // so all artifacts, including the witness, consistently describe that bug.
  const changed = sourceText
    .replace('bx = b ^ c', 'bx = b | c')
    .replace('bx_copy = c ^ b', 'bx_copy = c | b');
  save('fault.sv', changed);
  run(process.execPath, [cli, 'fault.sv', 'fault']);
  const fault = load(local('fault.sv'), local('fault'));
  const specDiff = compareSequentialCuts(parsed.source, fault.parsed.readback);
  assert.equal(specDiff.status, 'FAIL');
  prove('VerifyCSE');
  prove('AuditCSE', rules);
  reject('Shared', /before .* = spec /);
  return {
    crossedDriver: diff.counterexample,
    pulse,
    expected,
    actual,
    sharedFault: specDiff.counterexample,
  };
}

try {
  const file = single ? resolve(input) : example;
  const folder = single ? resolve(directory) : local('results');
  if (!single) run(process.execPath, [cli, file, folder]);
  const bundle = load(file, folder);
  const version = run('lean', ['--version']);
  assert.match(version, /version 4\.8\.0,/);
  for (const path of [
    '../Lowering',
    '../GateDecoder',
    '../fusion/Fusion',
    '../schedule/Schedule',
    '../schedule/Topology',
    '../sequential/Sequential',
    '../schedule-trace/ScheduleTrace',
    'CSE',
    'VerifyCSE',
    'AuditCSE',
    ...(single ? [] : ['Shared', 'AuditShared']),
  ]) {
    const name = basename(path);
    read(new URL(path + '.lean', import.meta.url), name + '.lean', sourceLimit);
    const expected =
      name === 'Lowering'
        ? ['Lowering.fourNand', 'Lowering.expandCorrect', 'Lowering.lowerCorrect']
        : name === 'AuditCSE'
          ? rules
          : name === 'AuditShared'
            ? spec
            : [];
    prove(name, expected);
  }
  const report = {
    version,
    goals: single ? rules : [...rules, ...spec],
    axioms: [],
    counts: bundle.counts,
    hashes: { ...hashes },
  };
  if (!single) {
    assert.deepEqual(bundle.counts, { rows: 8, source: 6, target: 3, removed: 3 });
    report.counterexamples = negatives(bundle);
  }
  console.log(JSON.stringify(report, null, 2));
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
