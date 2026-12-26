import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'lean-adder-'));
const local = (path) => join(dir, path);
function stage(name, data) {
  writeFileSync(local(name), data);
  console.log(name, createHash('sha256').update(data).digest('hex'));
}
function run(cmd, args, status = 0) {
  const result = spawnSync(cmd, args, {
    cwd: dir,
    env: { ...process.env, LEAN_PATH: dir },
    encoding: 'utf8',
    timeout: 300000,
  });
  if (result.error) throw result.error;
  const log = result.stdout + result.stderr;
  assert.equal(result.status, status, log);
  return log.trim();
}
function clean(name) {
  return "'" + name + "' does not depend on any axioms";
}
function prove(file, goals) {
  const log = run('lean', ['-o', file + '.olean', file + '.lean']);
  assert.equal(log, goals.map(clean).join('\n'));
  console.log(log);
}
function reject(file, expected, unaffected) {
  const log = run('lean', [file + '.lean'], 1);
  const failures = [
    ...log.matchAll(/tactic 'decide' proved that the proposition\n  (.+)\nis false/g),
  ];
  assert.deepEqual(
    failures.map((m) => m[1]),
    expected,
    log,
  );
  if (unaffected) assert.ok(log.includes(clean(unaffected)), log);
  console.log('Rejected as expected', expected);
}
const inputs = ['false true true', 'true false true'];
const source = readFileSync(
  new URL('../../docs/evidence/multistage/adder/input.ir.json', import.meta.url),
);
function mutate(pin, from, to) {
  const ir = JSON.parse(source);
  const pins = ir.components.find((c) => c.id === 'U3').terminals;
  assert.equal(pins[pin], from);
  pins[pin] = to;
  stage('input.ir.json', JSON.stringify(ir));
}

try {
  for (const file of ['lean-toolchain', 'Adder.lean', 'Readback.lean']) {
    stage(file, readFileSync(new URL(file, import.meta.url)));
  }
  const version = run('lean', ['--version']);
  assert.match(version, /version 4\.8\.0,/);
  console.log(version);
  stage('input.ir.json', source);
  prove('Adder', ['fullAdder', 'unusedGrounded']);
  if (process.argv.includes('--yosys')) {
    const probe = new URL('../../docs/evidence/hdl/yosys/probe.mjs', import.meta.url);
    const output = mkdtempSync(local('yosys-'));
    console.log(run(process.execPath, [fileURLToPath(probe), output]));
    stage('netlist.json', readFileSync(join(output, 'reference.json')));
    prove('Readback', ['equivalent', 'readbackSpec']);
    stage('netlist.json', readFileSync(join(output, 'mutant.json')));
    reject(
      'Readback',
      inputs.map((x) => 'execute readback ' + x + ' = simulate candidate ' + x),
    );
  }
  mutate('2', 'NXC', 'NAB');
  reject(
    'Adder',
    inputs.map((x) => 'simulate candidate ' + x + ' = some (spec ' + x + ')'),
    'unusedGrounded',
  );
  mutate('4', 'GND', 'VCC');
  reject('Adder', ['List.drop 9 candidate.fst = [(0, 0), (0, 0), (0, 0)]'], 'fullAdder');
} finally {
  rmSync(dir, { recursive: true, force: true });
}
