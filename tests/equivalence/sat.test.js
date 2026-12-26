import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { compareWithSat, replayWitness } from '../../packages/equivalence/sat.js';
import { checkPackage } from '../../packages/logic-devices/index.js';

const enabled = { enableSat: true };
const cli = fileURLToPath(new URL('../../scripts/hdl-compare.mjs', import.meta.url));
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const fixture = (file) => read(new URL('../../docs/evidence/' + file, import.meta.url));

function large() {
  const names = ['a.b', 'a_b', 'strange name; #', ...Array.from({ length: 14 }, (_, i) => 'x' + i)];
  const nodes = [];
  let prev = names[0];
  for (const name of names.slice(1)) {
    const id = 'stage' + nodes.length;
    nodes.push({ id, op: 'and', args: [prev, name] });
    prev = id;
  }
  const ports = names.map((name) => ({ name, direction: 'input', width: 1 }));
  ports.push(
    { name: 'Y', direction: 'output', width: 1, source: prev },
    { name: 'copy', direction: 'output', width: 1, source: names[0] },
  );
  return { ir_version: 'logic-ir/1.0', module: 'ignored; `include', ports, nodes };
}

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'hdl-compare-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = (name) => join(dir, name);
  const save = (name, data) => writeFileSync(file(name), JSON.stringify(data));
  function run(out, ...options) {
    const p = childProcess.spawnSync(
      process.execPath,
      [cli, ...options, file('a'), file('b'), file(out)],
      {
        timeout: 90_000,
        encoding: 'utf8',
      },
    );
    if (p.error) throw p.error;
    return p;
  }
  return { file, save, run };
}

test('SAT requires explicit opt-in and compatible, validated graphs exceeding the vector budget', (t) => {
  const call = t.mock.method(childProcess, 'spawnSync', () => assert.fail('must not invoke SAT'));
  const ir = large();
  assert.equal(compareWithSat(ir, ir).status, 'UNKNOWN');
  assert.equal(compareWithSat(ir, ir, { enableSat: 'yes' }).status, 'UNKNOWN');
  const other = structuredClone(ir);
  other.ports.at(-1).name = 'renamed';
  assert.equal(compareWithSat(ir, other, enabled).reason, 'INTERFACE_MISMATCH');
  other.nodes[0].args[0] = 'missing';
  assert.equal(compareWithSat(ir, other, enabled).reason, 'UNKNOWN_REFERENCE');
  const small = { ...ir, ports: [ir.ports[0], ir.ports.at(-1)], nodes: [] };
  assert.equal(compareWithSat(small, small, enabled).status, 'PASS');
  assert.equal(call.mock.callCount(), 0);
});

test('rejects failed processes, timeouts, incomplete logs, and incorrect SAT witnesses', (t) => {
  const ir = large();
  const success =
    "Final proof equation: \\diff = 1'0\nSAT proof finished - no model found: SUCCESS!\nEnd of script. Logfile hash: mock\nYosys 0.72 (mock)\n";
  let answer;
  t.mock.method(childProcess, 'spawnSync', (_, args, opts) => {
    assert.deepEqual(args, ['-Q', '-s', 'check.ys']);
    assert.doesNotMatch(readFileSync(join(opts.cwd, 'miter.v'), 'utf8'), /ignored|strange|include/);
    if (answer.witness)
      writeFileSync(join(opts.cwd, 'witness.json'), JSON.stringify(answer.witness));
    return { status: 0, stdout: success, ...answer };
  });
  const fail = success.replace('no model found: SUCCESS!', 'model found: FAIL!');
  const witness = { signal: Array.from({ length: 17 }, (_, i) => ({ name: 'i' + i, wave: '04' })) };
  for (const [mock, reason] of [
    [{ status: 1 }, 'YOSYS_ERROR'],
    [{ error: { code: 'ETIMEDOUT' } }, 'YOSYS_TIMEOUT'],
    [{ stdout: 'SAT proof finished - no model found: SUCCESS!' }, 'UNRECOGNIZED_SAT_RESULT'],
    [{ stdout: success + fail }, 'UNRECOGNIZED_SAT_RESULT'],
    [{ stdout: success + 'timeout' }, 'YOSYS_TIMEOUT'],
    [{ stdout: fail }, 'UNCONFIRMED_WITNESS'],
    [{ stdout: fail, witness: { signal: [] } }, 'UNCONFIRMED_WITNESS'],
    [{ stdout: fail, witness }, 'UNCONFIRMED_WITNESS'],
  ]) {
    answer = mock;
    const result = compareWithSat(ir, ir, enabled);
    assert.equal(result.status, 'UNKNOWN');
    assert.equal(result.reason, reason);
  }
});

test('CLI records replayable pin and source locations without overwriting an existing directory', (t) => {
  const { file, save, run } = workspace(t);
  const { logic, origins } = checkPackage(
    fixture('multistage/adder/input.ir.json'),
    fixture('hdl/adder/interface.json'),
  );
  save('a', logic);
  save('origins', origins);
  const node = logic.nodes.find((n) => n.id === 'U3.A');
  node.args[1] = node.args[0];
  save('b', logic);
  const result = run('case', '--left-origins', file('origins'));
  assert.equal(result.status, 1, result.stderr);
  const { status, locations, counterexample } = read(file('case/result.json'));
  assert.equal(status, 'FAIL');
  const { sourceLine, origin } = locations.left.COUT;
  assert.equal(origin.pins.Y, '3');
  assert.deepEqual(origin.inputNets, ['NAB', 'NXC']);
  assert.match(
    readFileSync(file('case/left.v'), 'utf8').split('\n')[sourceLine - 1],
    /assign U3_A/,
  );
  assert.deepEqual(
    replayWitness(
      read(file('case/left.logic.json')),
      read(file('case/right.logic.json')),
      counterexample.inputs,
    ),
    counterexample,
  );
  assert.match(run('case').stderr, /EEXIST/);
  save('a', large());
  save('b', large());
  assert.equal(run('budget').status, 2);
  assert.equal(read(file('budget/result.json')).reason, 'BUDGET_EXCEEDED');
  assert.ok(!existsSync(file('budget/miter.v')));
});

test(
  'real Yosys SAT compares a permuted 17-input chain and reproduces its changed gate',
  {
    skip: process.env.SCHEMATIC_YOSYS_TEST !== '1',
    timeout: 180000,
  },
  (t) => {
    const { file, save, run } = workspace(t);
    const ir = large();
    save('a', ir);
    ir.ports.reverse();
    ir.nodes.reverse();
    for (const node of ir.nodes) node.args.reverse();
    save('b', ir);
    const same = run('same', '--sat');
    assert.equal(same.status, 0, same.stderr + same.stdout);
    assert.equal(read(file('same/result.json')).status, 'PASS');
    assert.ok(!existsSync(file('same/witness.json')));
    ir.nodes[0].op = 'or';
    save('b', ir);
    const different = run('different', '--sat');
    assert.equal(different.status, 1, different.stderr + different.stdout);
    const { status, counterexample } = read(file('different/result.json'));
    assert.equal(status, 'FAIL');
    assert.deepEqual(counterexample.differentOutputs, ['Y']);
    assert.deepEqual(replayWitness(large(), ir, counterexample.inputs), counterexample);
    assert.equal(read(file('different/witness.json')).signal.length, 17);
  },
);
