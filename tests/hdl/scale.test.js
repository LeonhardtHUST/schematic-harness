import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { importVerilog } from '../../packages/hdl/import.js';
import { validConeAudit } from '../../packages/hdl/cone-binding.js';
import { atInterface } from '../../packages/hdl/interface.js';
import { createOperations } from '../../packages/protocol/operations.js';
import { candidate } from '../../packages/hdl/proof.js';
import { pinTable } from '../../packages/hdl/pin-table.js';
import {
  checkBatches,
  planCones,
  proveCones,
  replayCones,
} from '../../packages/hdl/proof-cones.js';
import { readVector } from '../../packages/hdl/read-vector.js';
import { readHierarchy } from '../../packages/hdl/read-hierarchy.js';
import { readSequentialHierarchy } from '../../packages/hdl/sequential-hierarchy.js';
import { readSequential } from '../../packages/hdl/sequential.js';

const dir = new URL('../../docs/evidence/hdl/scaled/', import.meta.url);
const text = (name) => readFileSync(new URL(name, dir), 'utf8');
const source = text('neighbors.v');
// Keep the same 24-bit support but include an AND outside the parity fragment.
const mixedReduction = text('reverse.v').replace('Z = X23 ^', 'Z = (X23 & X23) ^');
const methods = {
  scalar: (s) => candidate(s),
  vector: (s) => readVector(s),
  hierarchy: (s) => readHierarchy(s, { top: 'm' }),
  singleClock: (s) => readSequential(s),
  packedClock: (s) => readSequential(s, { vector: true }),
  composition: (s) => readSequentialHierarchy(s, { top: 'm' }),
};
const scalar = 'module m(input A, B, output Y); assign Y = A ^ B; endmodule';
const vector = 'module m(input [1:0] A, B, output [1:0] Y); assign Y = A ^ B; endmodule';
const seq =
  "module m(input logic clk, rst, d, output logic q); always_ff @(posedge clk) if (rst) q <= 1'b0; else q <= d; endmodule";
const packed =
  "module m(input logic clk, rst, input logic [1:0] d, output logic [1:0] q); always_ff @(posedge clk) if (rst) q <= '0; else q <= d; endmodule";

const pipeline = text('../composition/pipeline.sv').replace('module pipeline', 'module m');

test('the same source has an explicit acceptance set at the six proof front ends', () => {
  for (const [s, allowed] of [
    [scalar, ['scalar', 'vector', 'hierarchy']],
    ['\uFEFF' + scalar, ['scalar']],
    [scalar.replace('A ^ B', 'A ? A : B'), ['scalar']],
    [vector, ['vector', 'hierarchy']],
    [
      vector.replace('m(', 'm #(parameter integer W = 2) (').replaceAll('1:0', 'W-1:0'),
      ['hierarchy'],
    ],
    [seq, ['singleClock', 'packedClock']],
    [pipeline, ['composition']],
    [packed, ['packedClock']],
    [packed.replace('posedge', 'negedge'), ['packedClock']],
    [scalar + '/* translate_off */', []],
  ])
    for (const [key, parse] of Object.entries(methods)) {
      if (allowed.includes(key)) assert.doesNotThrow(() => parse(s), key + ' ' + s);
      else assert.throws(() => parse(s), key + ' ' + s);
    }
});

test('identifier, width and source budgets are checked on both sides of each boundary', () => {
  for (const [key, parse] of Object.entries(methods)) {
    const sequential = key.endsWith('Clock');
    const n = key === 'scalar' ? 256 : 128;
    const id = (length) =>
      key === 'composition'
        ? pipeline.replaceAll('data', 'd'.repeat(length))
        : sequential
          ? seq.replaceAll(' d', ' ' + 'd'.repeat(length))
          : scalar.replaceAll('A', 'A'.repeat(length));
    assert.doesNotThrow(() => parse(id(n)), key);
    assert.throws(() => parse(id(n + 1)), /identifier|256|128|name/i, key);
    const valid = key === 'composition' ? pipeline : sequential ? seq : scalar;
    assert.doesNotThrow(() => parse(valid.padEnd(1_048_576)), key);
    assert.throws(() => parse(valid.padEnd(1_048_577)), /too long|1 MiB/, key);
    if (!['scalar', 'singleClock'].includes(key)) {
      const bus = (width) =>
        key === 'composition'
          ? pipeline.replace('W = 2', 'W = ' + width)
          : (sequential ? packed : vector).replaceAll('1:0', width - 1 + ':0');
      assert.doesNotThrow(() => parse(bus(256)), key);
      assert.throws(() => parse(bus(257)), /256/, key);
    }
  }
  const nonASCII = '/*' + '汉'.repeat(350000) + '*/' + scalar;
  assert.throws(() => candidate(nonASCII), /1 MiB/);
  assert.doesNotThrow(() => readHierarchy(nonASCII, { top: 'm' }));
});

test('cone planning preserves both sides of a changed support, shared drivers and port identity', () => {
  const data = candidate(source, undefined, text('reverse.v'));
  const rows = planCones(data);
  assert.equal(rows.length, 25);
  assert.deepEqual(rows[0], { name: 'Y0', support: ['X0', 'X1'] });
  assert.equal(rows.at(-1).reason, undefined);
  const mixed = planCones(candidate(source, undefined, mixedReduction));
  assert.deepEqual(mixed.at(-1), { ...rows.at(-1), reason: 'SUPPORT_LIMIT' });
  assert.equal(rows.at(-1).support.length, 24);
  assert.equal(planCones(candidate(source, undefined, text('swapped.v'))).at(-1).reason, undefined);
  const stale = JSON.parse(data['candidate.json']).diagram;
  stale.nodes.find((g) => g.id === stale.ports.find((p) => p.name === 'Y0').source).args[0] = 'X8';
  assert.deepEqual(planCones(candidate(source, stale), ['Y0']), [
    { name: 'Y0', support: ['X0', 'X1', 'X8'] },
  ]);
  const pair = 'module m(input A, B, output X, Y); assign X=A & B; assign Y=X; endmodule';
  assert.deepEqual(
    planCones(candidate(pair)),
    ['X', 'Y'].map((name) => ({ name, support: ['A', 'B'] })),
  );
  for (const invalid of [[], ['X0'], ['Y0', 'Y0'], 'Y0', ['Y0', 'unknown']])
    assert.throws(() => planCones(data, invalid), /output names/);
});

test('the scaled report binds the saved sources, scopes and trusted Lean modules', () => {
  const report = JSON.parse(text('report.json'));
  const hash = (value) => createHash('sha256').update(value).digest('hex');
  assert.deepEqual(report.axioms, []);
  assert.equal(report.goals.length, 16);
  assert.ok(report.goals.includes('Scaled.readyEq'));
  assert.equal(report.goals.at(-1), 'ConeCircuit.complete');
  assert.deepEqual(report.rejected, [
    'stale bytes',
    'missing input in support',
    'incomplete coverage',
    'wrong gate with colliding names',
    'duplicate input after port permutation',
    'stale pin table',
    'incorrect input pin',
  ]);
  for (const [file, digest] of Object.entries(report.modules)) {
    const folder = file.startsWith('Cone') ? 'scaled' : 'frontend';
    assert.equal(
      hash(readFileSync(new URL('../../formal/lean/' + folder + '/' + file, import.meta.url))),
      digest,
    );
  }
  for (const check of report.cases) {
    const data = candidate(
      text(check.file),
      undefined,
      check.reference ? text(check.reference) : undefined,
    );
    for (const [name, contents] of Object.entries(data))
      assert.equal(hash(contents), check.hashes[name]);
    const plan = planCones(data, check.selected);
    const logic = JSON.parse(data['candidate.json']).actual.logic;
    assert.equal(logic.nodes.length, check.gates);
    assert.equal(logic.ports.filter((p) => p.direction === 'input').length, check.inputs);
    const proven = plan.filter((p) => !p.reason);
    assert.equal(check.proved, proven.length);
    assert.equal(check.hashes['cones.json'], hash(JSON.stringify(proven)));
    assert.deepEqual(
      check.skipped,
      plan.filter((p) => p.reason),
    );
    assert.equal(check.complete, proven.length === planCones(data).length);
  }
});

test('a timed-out batch keeps a single audited subset and isolates failed outputs', async () => {
  const plan = [
    { name: 'A' },
    { name: 'B' },
    { name: 'C', reason: 'SUPPORT_LIMIT' },
    { name: 'D' },
  ];
  const calls = [];
  const accepted = await checkBatches(plan, async (batch, deadline) => {
    const names = batch.map((p) => p.name).join('');
    if (calls.length) assert.ok(Number.isFinite(deadline));
    calls.push(names);
    if (names.includes('B')) throw Object.assign(Error('timeout'), { killed: true });
  });
  assert.deepEqual(calls, ['ABD', 'A', 'AB', 'AD']);
  assert.deepEqual(accepted, [{ name: 'A' }, { name: 'D' }]);
  assert.equal(plan[1].reason, 'LIMIT');
  assert.equal(plan[2].reason, 'SUPPORT_LIMIT');
});

test('the timed Lean run binds its partial proof and separate retry to the three-output input', () => {
  const { initialMs, attempts, certificate, retry } = JSON.parse(text('timeout.json'));
  const hash = (s) => createHash('sha256').update(s).digest('hex');
  assert.equal(initialMs, 100);
  assert.deepEqual(attempts, [
    { code: null, signal: 'SIGKILL' },
    { code: 0, signal: null },
    { code: 0, signal: null },
  ]);
  const files = candidate(text('mixed.v'));
  const [first, middle, third] = planCones(files);
  const { modules, goals } = JSON.parse(text('report.json'));
  const skipped = { ...third, reason: 'LIMIT' };
  assert.deepEqual(certificate.hashes, {
    ...modules,
    ...Object.fromEntries(Object.entries(files).map(([key, value]) => [key, hash(value)])),
    'cones.json': hash(JSON.stringify([first, middle])),
    'skipped.json': hash(JSON.stringify([skipped])),
  });
  assert.equal(certificate.source, files['actual.v']);
  assert.equal(certificate.reference, null);
  assert.deepEqual(certificate.candidate, JSON.parse(files['candidate.json']));
  assert.equal(certificate.complete, false);
  assert.deepEqual(certificate.goals, goals.slice(0, -1));
  assert.deepEqual(certificate.axioms, []);
  assert.deepEqual(certificate.outputs, [
    { ...first, status: 'PROVED' },
    { ...middle, status: 'PROVED' },
    { ...skipped, status: 'UNKNOWN' },
  ]);
  assert.deepEqual(retry, [{ ...third, status: 'PROVED' }]);
});

test('batch accounting checks completion time and the last millisecond of the retry budget', async (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  for (const invalid of [0, -1, 1.5, 120001, NaN, Infinity, '1', null]) {
    await assert.rejects(checkBatches([], assert.fail, undefined, invalid), /Initial batch/);
    await assert.rejects(
      proveCones(candidate(scalar), { lean: 'must-not-run', initialMs: invalid }),
      /Initial batch/,
    );
  }
  const first = [{ name: 'Y' }];
  const accepted = await checkBatches(
    first,
    async (_, deadline) => {
      assert.equal(deadline, 120000);
      now = deadline - 1;
    },
    undefined,
    120000,
  );
  assert.deepEqual(accepted, first);
  const late = [{ name: 'Y' }];
  const none = await checkBatches(
    late,
    async (_, deadline) => {
      assert.equal(deadline, 120000);
      now = deadline;
    },
    undefined,
    1,
  );
  assert.deepEqual(none, []);
  assert.equal(late[0].reason, 'LIMIT');

  const rows = Array.from({ length: 32 }, (_, i) => ({ name: 'Z' + i }));
  const limits = [];
  const retried = await checkBatches(rows, async (_, until) => {
    if (until === undefined) throw Error('first attempt failed');
    limits.push(until - now);
    if (limits.length === 1) {
      now = until - 1;
      throw Error('retry failed');
    }
    now = until;
  });
  assert.deepEqual(limits, [30000, 30000, 30000, 30000, 1]);
  assert.deepEqual(retried, []);
  assert.equal(rows[0].reason, 'LIMIT');
  assert.ok(rows.slice(1).every((p) => p.reason === 'RETRY_LIMIT'));
});

test('retry count and cancellation bound unsuccessful batches', async () => {
  const plan = Array.from({ length: 32 }, (_, i) => ({ name: 'Y' + i }));
  let attempts = 0;
  const accepted = await checkBatches(plan, async () => {
    attempts++;
    throw Error('check failed');
  });
  assert.deepEqual(accepted, []);
  assert.equal(attempts, 13);
  assert.equal(plan[0].reason, 'CHECK_FAILED');
  assert.equal(plan.at(-1).reason, 'RETRY_LIMIT');
  const cancel = new AbortController();
  await assert.rejects(
    checkBatches(
      [{ name: 'first' }, { name: 'second' }],
      async () => {
        cancel.abort();
        throw Error('stopped');
      },
      cancel.signal,
    ),
    /stopped/,
  );
  const late = new AbortController();
  await assert.rejects(
    checkBatches([{ name: 'Y' }], async () => late.abort(), late.signal),
    { name: 'AbortError' },
  );
});

test('a failed middle cone leaves two auditable observations over the original wiring', async () => {
  const { recovered } = JSON.parse(text('report.json'));
  const hash = (value) => createHash('sha256').update(value).digest('hex');
  const mixed = text(recovered.file);
  const { ir, contract } = importVerilog(mixed, 'gates');
  const { data } = await createOperations({}).operate({
    action: 'verilog',
    ir,
    options: { style: 'structural', contract },
  });
  const files = candidate(data.source, atInterface(data), mixed.replace('A ^ B', 'A & B'));
  for (const [name, contents] of Object.entries(files))
    assert.equal(hash(contents), recovered.hashes[name]);
  const physical = pinTable(ir, contract, data.ports);
  assert.equal(recovered.hashes['physical.json'], hash(JSON.stringify(physical)));
  assert.equal(recovered.status, 'PARTIAL');
  assert.ok(recovered.goals.includes('ConePins.correct'));
  assert.ok(!recovered.goals.includes('ConeCircuit.complete'));
  const [first, middle, third] = planCones(files);
  assert.deepEqual(recovered.outputs, [
    { ...first, status: 'PROVED' },
    { ...middle, reason: 'CHECK_FAILED', status: 'UNKNOWN' },
    { ...third, status: 'PROVED' },
  ]);
  assert.equal(recovered.hashes['cones.json'], hash(JSON.stringify([first, third])));
  assert.equal(
    recovered.hashes['skipped.json'],
    hash(JSON.stringify([{ ...middle, reason: 'CHECK_FAILED' }])),
  );
  const proof = JSON.parse(text('mixed.proof.json'));
  assert.ok(validConeAudit(proof));
  assert.deepEqual(proof, {
    format: 'hdl-cones/1',
    lean: '4.8.0',
    goals: recovered.goals,
    physical,
    axioms: [],
    hashes: recovered.hashes,
    candidate: JSON.parse(files['candidate.json']),
    source: files['actual.v'],
    reference: files['reference.v'],
    outputs: recovered.outputs,
    complete: false,
  });
  for (const file of ['Encoded', 'PinLogic', 'ConeBoard', 'ConePins']) {
    const folder =
      file === 'ConeBoard' ? 'scaled/legacy' : file.startsWith('Cone') ? 'scaled' : 'physical';
    const module = new URL('../../formal/lean/' + folder + '/' + file + '.lean', import.meta.url);
    assert.equal(recovered.hashes[file + '.lean'], hash(readFileSync(module)));
  }
  for (const mutate of [
    (p) => {
      p.outputs[1].reason = 'LIMIT';
    },
    (p) => {
      p.physical[8][1] = 'B';
    },
    (p) => {
      p.hashes['ConeLookup.lean'] = hash(
        readFileSync(new URL('../../formal/lean/scaled/ConeLookup.lean', import.meta.url)),
      );
    },
    (p) => {
      delete p.hashes['skipped.json'];
    },
    (p) => {
      p.goals.push('ConeCircuit.complete');
    },
  ]) {
    const stale = structuredClone(proof);
    mutate(stale);
    await assert.rejects(
      replayCones(stale, { outputs: ['FIRST'], lean: 'must-not-run' }),
      /binding/,
    );
  }
});

for (const width of [64, 72, 96]) {
  test(`the indexed wiring proof binds ${width} colliding XOR outputs and the exact checker version`, async () => {
    const wide = width > 64;
    const name = wide ? 'pinch' + width : 'pinch';
    const { ir, contract } = importVerilog(text(name + '.v'), 'gates');
    const { data } = await createOperations({}).operate({
      action: 'verilog',
      ir,
      options: { style: 'structural', contract },
    });
    const files = candidate(data.source, atInterface(data));
    const physical = pinTable(ir, contract, data.ports);
    const previous = JSON.parse(text('mixed.proof.json'));
    const proof = JSON.parse(text(name + '.proof.json'));
    const hash = (value) => createHash('sha256').update(value).digest('hex');
    const plan = planCones(files);
    assert.equal(plan.length, width);
    assert.equal(Buffer.byteLength(files['actual.v']) > 6 * 1024, wide);
    for (const { name, support } of plan) {
      const i = Number(name.slice(1));
      assert.deepEqual(support, ['X' + i, 'X' + ((i + 1) % width)].sort());
    }
    const hashes = {
      ...previous.hashes,
      ...Object.fromEntries(Object.entries(files).map(([k, v]) => [k, hash(v)])),
      'physical.json': hash(JSON.stringify(physical)),
      'cones.json': hash(JSON.stringify(plan)),
    };
    delete hashes['skipped.json'];
    const module = (name) => readFileSync(new URL('../../formal/lean/' + name, import.meta.url));
    hashes['ConeLookup.lean'] = hash(module('scaled/ConeLookup.lean'));
    hashes['ConeBoard.lean'] = hash(
      module(wide ? 'scaled/wide/ConeBoard.lean' : 'scaled/ConeBoard.lean'),
    );
    if (wide) {
      hashes['ConeBytes.lean'] = hash(module('scaled/ConeBytes.lean'));
      hashes['ReadArtifact.lean'] = hash(
        Buffer.concat([Buffer.from('import ConeBytes\n'), module('frontend/ReadArtifact.lean')]),
      );
    }
    assert.deepEqual(proof, {
      format: 'hdl-cones/1',
      lean: '4.8.0',
      goals: [...previous.goals, 'ConeCircuit.complete'],
      physical,
      axioms: [],
      hashes,
      candidate: JSON.parse(files['candidate.json']),
      source: data.source,
      reference: null,
      outputs: plan.map((p) => ({ ...p, status: 'PROVED' })),
      complete: true,
    });
    for (const mutate of [
      (p) => delete p.hashes['ConeLookup.lean'],
      ...(wide
        ? [
            (p) => delete p.hashes['ConeBytes.lean'],
            (p) => (p.hashes['ReadArtifact.lean'] = previous.hashes['ReadArtifact.lean']),
            (p) => (p.hashes['ConeBoard.lean'] = hash(module('scaled/ConeBoard.lean'))),
          ]
        : []),
      (p) => (p.hashes['ConeBoard.lean'] = previous.hashes['ConeBoard.lean']),
      (p) => (p.hashes['ConeLookup.lean'] = previous.hashes['ConeIndex.lean']),
      (p) => (p.goals = previous.goals),
      (p) => (p.physical[8][1] = 'X44'),
    ]) {
      const stale = structuredClone(proof);
      mutate(stale);
      await assert.rejects(
        replayCones(stale, { outputs: ['Y0'], lean: 'must-not-run' }),
        /binding/,
      );
    }
  });
}

test('an explicitly selected replay rejects altered byte, scope or support metadata before invoking Lean', async () => {
  const proof = JSON.parse(text('partial.proof.json'));
  assert.equal(proof.complete, false);
  assert.equal(proof.outputs.at(-1).reason, 'SUPPORT_LIMIT');
  const options = { outputs: ['Y11'], lean: 'must-not-run' };
  for (const mutate of [
    (p) => {
      p.source += ' ';
    },
    (p) => {
      p.complete = true;
    },
    (p) => {
      p.goals.push('ConeCircuit.complete');
    },
    (p) => {
      p.outputs[0].support.pop();
    },
    (p) => {
      p.outputs.at(-1).status = 'PROVED';
    },
    (p) => {
      p.hashes['cones.json'] = 'changed';
    },
    (p) => {
      p.hashes['skipped.json'] = 'changed';
    },
    (p) => {
      p.axioms = ['sorryAx'];
    },
  ]) {
    const other = structuredClone(proof);
    mutate(other);
    await assert.rejects(replayCones(other, options), /binding/);
  }
  const files = candidate(source);
  await assert.rejects(proveCones({ ...files, 'reference.v': source }, options), /binding/);
});

test('a plan that reaches its total support budget can still select the last shared output', () => {
  const inputs = Array.from({ length: 16 }, (_, i) => 'A'.repeat(228) + i);
  const outputs = Array.from({ length: 300 }, (_, i) => 'Z' + i);
  const source =
    'module fanout(input ' +
    inputs.join(',') +
    ',output ' +
    outputs.join(',') +
    ');' +
    'wire shared = ' +
    inputs.join(' ^ ') +
    ';' +
    outputs.map((name) => 'assign ' + name + '=shared;').join('') +
    'endmodule';
  const files = candidate(source);
  const plan = planCones(files);
  assert.equal(plan[0].support.length, 16);
  assert.equal(plan.at(-1).reason, 'PLAN_LIMIT');
  assert.deepEqual(planCones(files, ['Z299']), [{ name: 'Z299', support: inputs.sort() }]);
});

if (process.env.SCHEMATIC_TEST_PROOF === '1')
  test('selecting only an over-budget output reports its limit without writing a proof', (t) => {
    const work = mkdtempSync(join(tmpdir(), 'cone-limit-'));
    t.after(() => rmSync(work, { recursive: true, force: true }));
    const out = join(work, 'proof.json');
    const cli = fileURLToPath(new URL('../../scripts/hdl-prove-cones.mjs', import.meta.url));
    const ref = join(work, 'mixed-reduction.v');
    writeFileSync(ref, mixedReduction);
    const args = [cli, 'neighbors.v', out, '--reference', ref, '--output', 'Z'];
    const run = () => {
      const result = spawnSync(process.execPath, args, { cwd: dir, encoding: 'utf8' });
      assert.equal(result.status, 2, result.stderr);
      assert.equal(result.stderr, '');
      const report = JSON.parse(result.stdout);
      assert.equal(report.status, 'UNKNOWN');
      assert.equal(report.reason, 'CONE_LIMIT');
      assert.equal(report.complete, false);
      assert.deepEqual(report.outputs, [JSON.parse(text('partial.proof.json')).outputs.at(-1)]);
    };
    run();
    assert.equal(existsSync(out), false);
    writeFileSync(out, 'existing');
    run();
    assert.equal(readFileSync(out, 'utf8'), 'existing');
  });

test('a failed Lean stage preserves planning failures without reporting a proved output', async () => {
  const data = candidate(source, undefined, mixedReduction);
  const result = await proveCones(data, { lean: process.execPath });
  assert.equal(result.status, 'UNKNOWN');
  assert.equal(result.reason, 'CHECK_FAILED');
  assert.equal(result.certificate, undefined);
  assert.ok(result.outputs.every((p) => p.status === 'UNKNOWN'));
  assert.equal(result.outputs.at(-1).reason, 'SUPPORT_LIMIT');
  assert.equal(result.outputs[0].reason, 'CHECK_FAILED');
});

test('the workbench summary matches fresh gate extraction and the exported namespace', async () => {
  const { ir, contract } = importVerilog(source, 'gates');
  const receipts = JSON.parse(text('workbench.json'));
  assert.deepEqual(
    receipts.map((r) => r.status),
    ['PROVED', 'PROVED'],
  );
  const hash = (value) => createHash('sha256').update(value).digest('hex');
  for (const record of receipts) {
    const reference = text(record.file);
    const { data } = await createOperations({}).operate({
      action: 'verilog',
      ir,
      options: { style: 'structural', contract, verify: { reference } },
    });
    const files = candidate(data.source, atInterface(data), reference);
    const selected = planCones(files).filter((p) => !p.reason);
    assert.equal(record.proved, selected.length);
    assert.equal(record.readback, data.verification.readback.status);
    assert.equal(record.comparison, data.verification.comparison.status);
    assert.equal(record.selection, hash(JSON.stringify(selected)));
    assert.equal(record.source, hash(data.source));
    assert.equal(record.reference, hash(reference));
    assert.equal(record.physical, hash(JSON.stringify(pinTable(ir, contract, data.ports))));
    assert.deepEqual(record.pins, ['ConeBoard.checkEq', 'ConePins.correct', 'ConePins.binding']);
  }
});
