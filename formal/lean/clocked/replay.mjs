// Run only the trusted, fixed fixtures. No SystemVerilog tool is needed here.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

assert.equal(process.argv.length, 2, 'Usage: node formal/lean/clocked/replay.mjs');
const dir = mkdtempSync(join(tmpdir(), 'lean-clocked-'));
const file = (name) => join(dir, name);
function stage(name, relative = name) {
  const data = readFileSync(new URL(relative, import.meta.url));
  writeFileSync(file(name), data);
  console.log(name, createHash('sha256').update(data).digest('hex'));
}
function run(args, status = 0) {
  const r = spawnSync('lean', args, {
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
function change(name, from, to) {
  const original = readFileSync(file(name), 'utf8');
  const updated = original.replace(from, to);
  assert.notEqual(updated, original);
  writeFileSync(file(name), updated);
}
function reject(name, marker, count) {
  const log = run(['Clocked.lean'], 1);
  const goals = [
    ...log.matchAll(/tactic 'decide' proved that the proposition\n  ([\s\S]*?)\nis false/g),
  ];
  assert.equal(goals.length, count, log);
  assert.ok(
    goals.every((m) => m[1].startsWith(marker)),
    log,
  );
  console.log('Rejected', count, 'incorrect transitions for', name);
}

try {
  stage('lean-toolchain', '../lean-toolchain');
  stage('Clocked.lean');
  stage('Audit.lean');
  for (const name of ['dff.sv', 'counter4.sv'])
    stage(name, '../../../docs/evidence/hdl/clocked/' + name);
  const version = run(['--version']);
  assert.match(version, /version 4\.8\.0,/);
  console.log(version);
  const build = ['-o', 'Clocked.olean', 'Clocked.lean'];
  assert.equal(run(build), '');
  const log = run(['Audit.lean']);
  const goals = [
    'Clocked.refine',
    'Clocked.dffStep',
    'Clocked.dffTrace',
    'Clocked.countStep',
    'Clocked.countTrace',
    'Audit.binding',
  ];
  assert.equal(log, goals.map((g) => "'" + g + "' does not depend on any axioms").join('\n'));
  console.log(log);
  // Even a whitespace change preserving the decoder's result invalidates a
  // cached .olean. The remaining changes target concrete transition errors.
  change('dff.sv', '  always_ff', '   always_ff');
  assert.match(run(['Audit.lean'], 1), /but is expected to have type\n  artifact =/);
  console.log('Rejected stale source binding');
  change('dff.sv', '   always_ff', '  always_ff');
  change('dff.sv', "1'b0", "1'b1");
  reject('dffStep', 'dff ', 4);
  change('dff.sv', "1'b1", "1'b0");
  change('counter4.sv', "4'd1", "4'd0");
  reject('countStep', 'unsigned (count ', 16);
  change('counter4.sv', "4'd0 : q", "4'd1 : q");
  change('dff.sv', 'posedge clk', 'posedge clk or posedge rst');
  assert.match(run(['Clocked.lean'], 1), /DFF decode failed/);
  console.log('Rejected asynchronous event control');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
