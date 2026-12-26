import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseUniqueJson } from '../../../packages/core/json-text.js';
import { readSequential, emitSequential } from '../../../packages/hdl/sequential.js';
import { emitRegisterBank } from '../../../packages/hdl/sequential-registers.js';
import { mapRegisters, checkRegisters } from '../../../packages/logic-devices/registers.js';
import { compareSequentialVectors } from '../../../packages/equivalence/sequential-vector.js';

const cli = fileURLToPath(new URL('../../../scripts/hdl-sequential.mjs', import.meta.url));
const evidence = new URL('../../../docs/evidence/hdl/registers/', import.meta.url);
const dir = mkdtempSync(join(tmpdir(), 'lean-register-'));
const path = (name) => join(dir, name);
const read = (name) => readFileSync(path(name), 'utf8');
const write = (name, data) => writeFileSync(path(name), data);
const data = (name) => parseUniqueJson(read(name));
const hashes = {};
const digest = (name) => {
  hashes[name] = createHash('sha256').update(read(name)).digest('hex');
};
const goals = [
  'Bank.exclusive',
  'Bank.one',
  'Bank.all',
  'Bank.stepEq',
  'Bank.traces',
  'Capture.oneBit',
  'Capture.threeBits',
  'Capture.eightBits',
  'Capture.function',
  'Capture.contract',
  'Capture.allTraces',
  'AuditBank.binding',
];
function run(cmd, args, status = 0) {
  const result = spawnSync(cmd, args, {
    cwd: dir,
    env: { ...process.env, LEAN_PATH: dir },
    timeout: 180000,
    encoding: 'utf8',
  });
  if (result.error) throw result.error;
  const text = (result.stdout + result.stderr).replaceAll('\r\n', '\n').trim();
  assert.equal(result.status, status, text);
  return text;
}
const compile = (name) => run('lean', ['-o', name + '.olean', name + '.lean']);
const axioms = (names) => names.map((g) => "'" + g + "' does not depend on any axioms").join('\n');

try {
  for (const name of [
    '../lean-toolchain',
    '../Lowering.lean',
    '../GateDecoder.lean',
    '../sequential/Sequential.lean',
    'Bank.lean',
    'Capture.lean',
    'AuditBank.lean',
  ]) {
    copyFileSync(new URL(name, import.meta.url), path(basename(name)));
    digest(basename(name));
  }
  const version = run('lean', ['--version']);
  assert.match(version, /version 4\.8\.0,/);
  for (const name of ['capture.sv', 'SN74HC74N.sv']) {
    copyFileSync(new URL(name, evidence), path(name));
    digest(name);
  }
  const receipts = [];
  const source = read('capture.sv');
  for (const W of [1, 3, 8]) {
    const out = 'W' + W;
    const result = parseUniqueJson(
      run(process.execPath, [
        cli,
        'capture.sv',
        out,
        '--vector',
        '--param',
        'W=' + W,
        '--registers',
      ]),
    );
    const file = (name) => out + '/' + name;
    const src = data(file('sequential.json'));
    const pins = data(file('registers.json'));
    const mapping = data(file('register-map.json'));
    const parsed = readSequential(source, { vector: true, parameters: { W } });
    assert.deepEqual(parsed.ir, src);
    assert.deepEqual(parsed.parameters, { W, HI: W + 1 });
    assert.deepEqual(data(file('parameters.json')), parsed.parameters);
    assert.equal(src.core.registers.length, 2 * W + 1);
    assert.equal(pins.components.length, W + 1);
    assert.deepEqual(pins, mapRegisters(src));
    assert.deepEqual(mapping, checkRegisters(src, pins));
    assert.equal(mapping.bits.length, 2 * W + 1);
    assert.deepEqual(mapping.unused, ['U' + (W + 1) + '.B']);
    assert.equal(emitRegisterBank(src, pins), read(file('registers.sv')));
    assert.equal(emitSequential(src), read(file('emitted.sv')));
    const dst = readSequential(read(file('emitted.sv')), { vector: true }).ir;
    assert.deepEqual(data(file('readback.json')), dst);
    assert.deepEqual(result.roundTrip, compareSequentialVectors(src, dst));
    assert.deepEqual(result, data(file('comparison.json')));
    assert.equal(result.roundTrip.status, 'PASS');
    for (const name of [
      'parameters.json',
      'sequential.json',
      'registers.json',
      'register-map.json',
      'registers.sv',
      'emitted.sv',
      'readback.json',
      'comparison.json',
    ])
      digest(file(name));
    receipts.push({
      W,
      registers: mapping.bits.length,
      packages: pins.components.length,
      roundTrip: result.roundTrip,
    });
  }
  assert.equal(
    compile('Lowering'),
    axioms(['Lowering.fourNand', 'Lowering.expandCorrect', 'Lowering.lowerCorrect']),
  );
  for (const name of ['GateDecoder', 'Sequential', 'Bank', 'Capture'])
    assert.equal(compile(name), '');
  assert.equal(run('lean', ['AuditBank.lean']), axioms(goals));

  // Binding must re-read the source text even if all active wires are unchanged.
  write('capture.sv', source + '// stale\n');
  assert.match(run('lean', ['AuditBank.lean'], 1), /but is expected to have type\n  frozen =/);
  write('capture.sv', source);

  const irFile = 'W3/sequential.json',
    pinFile = 'W3/registers.json';
  const goodIR = read(irFile),
    goodPins = read(pinFile);
  const src = data(irFile),
    pins = data(pinFile);
  const broken = structuredClone(pins);
  broken.components[0].terminals[2] = 'en';
  assert.throws(() => checkRegisters(src, broken), /U1\.2/);
  write(pinFile, JSON.stringify(broken));
  const fault = run('lean', ['Capture.lean'], 1);
  assert.match(fault, /decide.*proved that the proposition/);
  assert.match(fault, /w3/);
  assert.equal((fault.match(/is false/g) ?? []).length, 1);
  write(pinFile, goodPins);

  const late = readSequential(source.replace('posedge clk', 'negedge clk'), { vector: true }).ir;
  assert.throws(() => mapRegisters(late), /rising clock/);
  write(irFile, JSON.stringify(late));
  assert.match(run('lean', ['AuditBank.lean'], 1), /control mismatch/);
  write(irFile, goodIR);

  // A new implementation and its board agree with one another but violate
  // the independent old-stage contract on the very first enabled load.
  const bad = source.replace('en ? stage : q', 'en ? data : q');
  assert.notEqual(source, bad);
  write('capture.sv', bad);
  const result = parseUniqueJson(
    run(process.execPath, [cli, 'capture.sv', 'fault', '--vector', '--registers']),
  );
  assert.equal(result.roundTrip.status, 'PASS');
  const mutant = data('fault/sequential.json');
  checkRegisters(mutant, data('fault/registers.json'));
  for (const name of ['sequential.json', 'registers.json', 'registers.sv'])
    copyFileSync(path('fault/' + name), path('W3/' + name));
  const errors = run('lean', ['Capture.lean'], 1);
  assert.match(errors, /drivers w3/);
  assert.doesNotMatch(errors, /decide.*proved that the proposition/);
  const trace = {
    initial: { q: '000', tag: 0, stage: '000' },
    events: [
      { event: 'assert', inputs: { en: 0, rst_n: 0, data: '000' } },
      { event: 'edge', inputs: { en: 1, rst_n: 1, data: '000' } },
    ],
  };
  const difference = compareSequentialVectors(src, mutant, trace);
  assert.equal(difference.status, 'FAIL');
  assert.equal(difference.trace.index, 1);
  assert.deepEqual(
    difference.trace.differences.filter((d) => d.group === 'outputs').map((d) => d.signal),
    ['q[2]', 'q[1]', 'q[0]'],
  );
  write('capture.sv', source);
  write(irFile, goodIR);
  write(pinFile, goodPins);
  write('W3/registers.sv', emitRegisterBank(src, pins));

  const proof = read('Capture.lean');
  const fake = proof.replace(
    /theorem allTraces [^]*?(?=end Capture)/,
    'theorem allTraces : True := True.intro\n',
  );
  assert.notEqual(fake, proof);
  write('Capture.lean', fake);
  assert.equal(compile('Capture'), '');
  assert.match(run('lean', ['AuditBank.lean'], 1), /wrong target: Capture.allTraces/);
  console.log(
    JSON.stringify(
      {
        version,
        goals,
        axioms: [],
        receipts,
        wrongDesign: { roundTrip: result.roundTrip, first: difference.trace },
        hashes,
      },
      null,
      2,
    ),
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
