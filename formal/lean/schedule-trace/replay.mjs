import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readVerilog } from '../../../packages/hdl/read-verilog.js';
import { runTrace } from '../../../packages/logic/sequential.js';

const cwd = mkdtempSync(join(tmpdir(), 'schedule-trace-'));
const local = (name) => join(cwd, name);
const save = (name, text) => writeFileSync(local(name), text);
const hashes = {};
const goals = [
  'ScheduleTrace.sampleRoots',
  'ScheduleTrace.composeTrace',
  'ShuffleTrace.interfaceOrder',
  'ShuffleTrace.covered',
  'ShuffleTrace.steps',
  'ShuffleTrace.traces',
  'ShuffleTrace.omittedDriver',
  'AuditTrace.binding',
];
function run(program, args, status = 0) {
  const r = spawnSync(program, args, {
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
function compile(module, expected = []) {
  assert.equal(
    run('lean', ['-o', module + '.olean', module + '.lean']),
    expected.map((name) => "'" + name + "' does not depend on any axioms").join('\n'),
  );
}
function stage(path, name, proof) {
  const data = readFileSync(path);
  hashes[name] = createHash('sha256').update(data).digest('hex');
  if (proof) assert.equal(hashes[name], proof.hashes[name], name);
  save(name, data);
  return data.toString('utf8');
}

function wrap(logic) {
  return {
    ir_version: 'sequential-ir/1.0',
    clock: { name: 'clk', edge: 'posedge' },
    reset: { name: 'rst_n', active: 0, kind: 'async' },
    registers: [
      { name: 'A', next: 'Z', reset: 0 },
      { name: 'B', next: 'Y', reset: 1 },
    ],
    portOrder: ['clk', 'rst_n', 'C', 'W'],
    logic,
  };
}
function check(source, output) {
  let steps = 0;
  for (const logic of [source, output])
    for (const A of [0, 1])
      for (const B of [0, 1])
        for (const C of [0, 1])
          for (const [event, rst_n] of [
            ['assert', 0],
            ['edge', 0],
            ['edge', 1],
          ]) {
            const state = rst_n ? { A: 1 - (B & (A | C)), B: A ^ B } : { A: 0, B: 1 };
            const trace = { initial: { A, B }, events: [{ event, inputs: { C, rst_n } }] };
            assert.deepEqual(runTrace(wrap(logic), trace), [
              { state, outputs: { W: state.A & C } },
            ]);
            steps++;
          }

  // Model the extra unreported tap on aa. The eliminated location is
  // initialized to zero in the concrete Lean machine.
  const [before, after] = structuredClone([source, output]);
  assert.ok(before.nodes.some((n) => n.id === 'aa'));
  assert.ok(!after.nodes.some((n) => n.id === 'aa'));
  after.nodes.push({ id: 'aa', op: 'zero', args: [] });
  for (const graph of [before, after]) graph.ports.find((p) => p.name === 'Z').source = 'aa';
  const trace = {
    initial: { A: 1, B: 0 },
    events: [
      { event: 'assert', inputs: { C: 1, rst_n: 0 } },
      { event: 'edge', inputs: { C: 1, rst_n: 1 } },
    ],
  };
  const kept = runTrace(wrap(before), trace);
  const lost = runTrace(wrap(after), trace);
  const reset = { state: { A: 0, B: 1 }, outputs: { W: 0 } };
  assert.deepEqual(kept, [reset, { state: { A: 1, B: 1 }, outputs: { W: 1 } }]);
  assert.deepEqual(lost, [reset, reset]);
  return { steps, omittedDriver: { trace, kept, lost } };
}

try {
  const version = run('lean', ['--version']);
  const evidence = new URL('../../../docs/evidence/hdl/schedule/', import.meta.url);
  const report = JSON.parse(readFileSync(new URL('report.json', evidence), 'utf8'));
  assert.equal(version, report.version);
  const source = stage(new URL('shuffle.v', evidence), 'input.v', report);
  run(process.execPath, [
    fileURLToPath(new URL('../../../scripts/hdl-optimize.mjs', import.meta.url)),
    'input.v',
    'result',
  ]);
  for (const file of ['fusion.json', 'lowering.json', 'schedule.json', 'comparison.json'])
    stage(local('result/' + file), file, report);
  const output = stage(local('result/structural.v'), 'structural.v', report);
  const observations = check(readVerilog(source).logic, readVerilog(output).logic);
  for (const file of [
    '../Lowering',
    '../GateDecoder',
    '../fusion/Fusion',
    '../fusion/VerifyFusion',
    '../schedule/Schedule',
    '../schedule/Topology',
    '../schedule/VerifySchedule',
    '../sequential/Sequential',
    'ScheduleTrace',
    'ShuffleTrace',
    'AuditTrace',
  ]) {
    const name = basename(file) + '.lean';
    stage(
      new URL(file + '.lean', import.meta.url),
      name,
      name in report.hashes ? report : undefined,
    );
  }
  compile('Lowering', ['Lowering.fourNand', 'Lowering.expandCorrect', 'Lowering.lowerCorrect']);
  for (const name of [
    'GateDecoder',
    'Fusion',
    'VerifyFusion',
    'Schedule',
    'Topology',
    'VerifySchedule',
    'Sequential',
    'ScheduleTrace',
    'ShuffleTrace',
  ])
    compile(name);
  compile('AuditTrace', goals);

  const proof = readFileSync(local('ShuffleTrace.lean'), 'utf8');
  save('ShuffleTrace.lean', proof.replace('drivers := [8,5]', 'drivers := [7,5]'));
  assert.match(
    run('lean', ['ShuffleTrace.lean'], 1),
    /protectedCut roots machine = true\nis false/,
  );
  save('structural.v', output + '// stale\n');
  assert.match(
    run('lean', ['AuditTrace.lean'], 1),
    /but is expected to have type\n  VerifySchedule.frozen =/,
  );
  save('structural.v', output);
  save(
    'ShuffleTrace.lean',
    proof.replace(
      /theorem traces[^]*?(?=-- If an unreported)/,
      'theorem traces : True := True.intro\n\n',
    ),
  );
  compile('ShuffleTrace');
  assert.match(run('lean', ['AuditTrace.lean'], 1), /wrong target: ShuffleTrace.traces/);
  console.log(JSON.stringify({ version, goals, axioms: [], ...observations, hashes }, null, 2));
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
