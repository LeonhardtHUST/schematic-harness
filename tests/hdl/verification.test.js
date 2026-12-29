import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createService } from '../../apps/server/index.js';
import { createClient } from '../../packages/client/index.js';
import { prepare, rename } from '../../packages/editor/model.js';
import { createOperations } from '../../packages/protocol/operations.js';
import { importVerilog } from '../../packages/hdl/import.js';
import { verifyExport } from '../../packages/hdl/verification.js';
import { checkBinding } from '../../packages/workbench/verification.js';

const text = (file) =>
  readFileSync(new URL('../../docs/evidence/hdl/' + file, import.meta.url), 'utf8');
const sha = (value) => createHash('sha256').update(value).digest('hex');
const audited = JSON.parse(text('host-proof/report.json'));
const half = text('examples/half.v');
const request = async ({ ir, contract }, style, reference) => {
  const result = await createOperations({}).operate({
    action: 'verilog',
    ir,
    options: { contract, style, verify: { reference } },
  });
  assert.ok(result.ok, result.error?.message);
  return result.data;
};

for (const [prefix, spec, file, mode] of [
  ['dsh/', 'half', 'examples/half.v', 'gates'],
  ['dsh/nand/', 'nand', 'dsh/half-nand.v', 'packages'],
  ['siyuan/after-', 'mixed', 'examples/mixed.v', 'gates'],
  ['adder/', 'adder', 'adder/structural.v'],
])
  test('bind both actual exports to independently audited Lean files for ' + spec, async () => {
    const reference = text(file);
    const diagram = mode
      ? importVerilog(reference, mode)
      : {
          ir: JSON.parse(text('../multistage/adder/input.ir.json')),
          contract: JSON.parse(text('adder/interface.json')),
        };
    for (const style of ['assign', 'structural']) {
      const artifact = prefix + style + '.v';
      const data = await request(diagram, style, reference);
      assert.equal(data.source, text(artifact));
      const { verification: v } = data;
      assert.equal(v.format, 'hdl-verification/1');
      assert.equal(v.binding.sourceSha256, sha(text(artifact)));
      assert.equal(v.binding.referenceSha256, sha(reference));
      await checkBinding(data, diagram.ir, { style, contract: diagram.contract, reference });
      assert.deepEqual(v.readback, {
        status: 'PASS',
        checked: spec === 'half' || spec === 'nand' ? 4 : 8,
      });
      assert.deepEqual(v.comparison, v.readback);
      assert.equal(v.proof.artifact, artifact);
      assert.equal(v.proof.scope, 'export');
      assert.equal(v.proof.status, 'MATCHED');
      assert.equal(v.proof.lean, '4.8.0');
      if (mode) {
        assert.equal(audited.hashes[artifact], v.binding.sourceSha256);
        assert.equal(
          v.proof.theorem,
          'Hosts.' + spec + (style === 'assign' ? 'Assign' : 'Structural') + 'Correct',
        );
        assert.ok(audited.goals.includes(v.proof.theorem));
        assert.deepEqual(audited.axioms, []);
      } else assert.equal(v.proof.theorem, 'readbackSpec');
    }
  });

test('a matching Lean archive is specific to the export, independent from the supplied reference', async () => {
  const { ir, contract } = importVerilog(half, 'gates');
  const reference = half.replace('A ^ B', 'A & B').replace('COUT = A & B', 'COUT = A ^ B');
  const data = await request({ ir, contract }, 'assign', reference);
  const v = data.verification;
  assert.equal(v.proof.status, 'MATCHED');
  assert.equal(v.comparison.status, 'FAIL');
  assert.deepEqual(v.comparison.counterexample, {
    inputs: { A: 0, B: 1 },
    left: { SUM: 0, COUT: 1 },
    right: { SUM: 1, COUT: 0 },
    differentOutputs: ['COUT', 'SUM'],
  });
  assert.deepEqual(
    v.locations.map(({ output, component, driverLine, outputLine, pins, reference }) => [
      output,
      component,
      pins.Y,
      driverLine,
      outputLine,
      reference.line,
    ]),
    [
      ['COUT', 'G2', 'Y', 10, 11, 3],
      ['SUM', 'G1', 'Y', 9, 12, 2],
    ],
  );
  const options = { style: 'assign', contract, reference };
  const tampered = structuredClone(data);
  tampered.verification.locations[0].pins.Y = 'B';
  tampered.verification.locations[0].driverLine = 1;
  tampered.verification.changedInput = { component: 'G3', pin: 'X' };
  const restored = await checkBinding(tampered, ir, options);
  assert.deepEqual(restored.verification.locations, v.locations);
  assert.equal(restored.verification.changedInput, undefined);
  tampered.verification.comparison.counterexample.right.SUM = 0;
  await assert.rejects(checkBinding(tampered, ir, options), /反例/);
  for (const args of [
    [{ ...data, source: data.source + ' ' }, ir, options],
    [data, { ...ir, document_id: 'another' }, options],
    [data, ir, { ...options, contract: { ...contract, module: 'x' } }],
    [data, ir, { ...options, style: 'structural' }],
    [data, ir, { ...options, reference: reference + ' ' }],
    [data, ir, { ...options, reference: undefined }],
    [data, ir, options, { id: 'other', revision: 1 }],
  ])
    await assert.rejects(checkBinding(...args), /不匹配/);

  const exactFn = await request({ ir, contract: { ...contract, module: 'other' } }, 'assign', half);
  assert.equal(exactFn.verification.comparison.status, 'PASS');
  assert.equal(exactFn.verification.proof.status, 'UNMATCHED');
  const altered = { ...data, source: data.source.replace('A ^ B', 'A & B') };
  const bad = verifyExport(altered, ir, contract, 'assign', half);
  assert.equal(bad.readback.status, 'FAIL');
  assert.equal(bad.proof.status, 'UNMATCHED');
  assert.equal(bad.comparison.status, 'UNKNOWN');
  assert.equal(bad.locations, undefined);
});

test('readback uses the emitted names for renamed schematic ports and preserves the physical pin', async () => {
  const { ir, contract } = importVerilog(half, 'gates');
  const project = prepare({ ir });
  rename(project, 'SUM', 'out.sum');
  rename(project, 'A', 'in.A');
  contract.outputs = contract.outputs.map((n) => (n === 'SUM' ? 'out.sum' : n));
  contract.inputs = contract.inputs.map((n) => (n === 'A' ? 'in.A' : n));
  const reference = '\ufeff' + half.replaceAll('SUM', 'out_sum').replace(/\bA\b/g, 'in_A');
  const current = { ir: project.ir, contract };
  const { verification: v } = await request(current, 'assign', reference);
  assert.equal(v.binding.referenceSha256, sha(reference));
  assert.equal(v.readback.status, 'PASS');
  assert.equal(v.comparison.status, 'PASS');
  const wrong = await request(current, 'assign', reference.replace('in_A ^ B', 'in_A & B'));
  assert.equal(wrong.verification.comparison.status, 'FAIL');
  const [location] = wrong.verification.locations;
  assert.equal(location.output, 'out_sum');
  assert.equal(location.net, 'out.sum');
  assert.equal(location.component, 'G1');
  assert.equal(location.pins.Y, 'Y');
  assert.equal(location.reference.line, 2);
});

test('untrusted status, omitted references, unsupported input and limits fail separately', async () => {
  const { ir, contract } = importVerilog(half, 'gates');
  const { operate } = createOperations({});
  for (const verify of [
    null,
    [],
    1,
    { status: 'PASS' },
    { proof: { status: 'MATCHED' } },
    { reference: 5 },
    { reference: '中'.repeat(350000) },
  ]) {
    const r = await operate({
      action: 'verilog',
      ir,
      options: { contract, style: 'assign', verify },
    });
    assert.equal(r.error.code, 'INVALID_REQUEST');
  }
  const plain = await operate({ action: 'verilog', ir, options: { contract, style: 'assign' } });
  assert.equal(plain.data.verification, undefined);
  const none = await request({ ir, contract }, 'assign');
  assert.equal(none.verification.comparison, undefined);
  for (const bad of ['', 'not HDL', half.replaceAll('SUM', 'S')]) {
    const { verification: v } = await request({ ir, contract }, 'assign', bad);
    assert.equal(v.readback.status, 'PASS');
    assert.equal(v.comparison.status, 'UNSUPPORTED');
    assert.equal(v.locations, undefined);
  }
  const names = Array.from({ length: 17 }, (_, i) => 'a' + i);
  const large =
    'module parity17(input ' +
    names.join(',') +
    ',output Y); assign Y=' +
    names.join('^') +
    ';endmodule';
  const unknown = await request(importVerilog(large, 'gates'), 'assign', large);
  assert.equal(unknown.verification.readback.status, 'UNKNOWN');
  assert.equal(unknown.verification.comparison.status, 'UNKNOWN');
  assert.equal(unknown.verification.proof.status, 'UNMATCHED');
});

test('paired verification binds only the authorized latest revision, even on layout-only edits', async (t) => {
  const { server, pairing } = createService();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const owner = createClient(base),
    paired = createClient(base),
    note = createClient(base);
  await owner.pair(pairing);
  await note.pair(pairing, 'siyuan');
  const { ir, contract } = importVerilog(text('dsh/half-nand.v'), 'packages');
  const { id, project } = await owner.save({ title: 'fixture', project: { ir } });
  const other = await owner.save({ title: 'separate', project });
  const { code } = await owner.call('invite', { id });
  await paired.pair(code, 'dsh');
  const params = { revision: 1, contract, style: 'structural', reference: half };
  const v1 = await paired.verifyDocument(id, params);
  await checkBinding(v1, ir, params, { id, revision: 1 });
  assert.equal(v1.verification.proof.theorem, 'Hosts.nandStructuralCorrect');
  assert.equal(v1.verification.comparison.status, 'PASS');
  await assert.rejects(paired.verifyDocument(other.id, params), { code: 'NOT_FOUND' });
  await assert.rejects(note.verifyDocument(id, params), { code: 'EMBED_ONLY' });
  await assert.rejects(paired.operate('verilog', ir, params), { code: 'DOCUMENT_ONLY' });
  for (const key of ['ir', 'action', 'verification', 'execute', 'project', 'proof'])
    await assert.rejects(paired.verifyDocument(id, { ...params, [key]: ir }), {
      code: 'INVALID_REQUEST',
    });
  project.layout.parts[0].x += 10;
  await owner.save({ id, revision: 1, project, title: 'layout' });
  await assert.rejects(paired.verifyDocument(id, params), { code: 'REVISION_CONFLICT' });
  await assert.rejects(checkBinding(v1, ir, params, { id, revision: 2 }), /不匹配/);
  const v2 = await paired.verifyDocument(id, { ...params, revision: 2 });
  assert.equal(v2.source, v1.source);
  assert.deepEqual(v2.verification.binding.document, { id, revision: 2 });
  const faulty = text('dsh/half-nand.v').replace('COUT, t, t', 'COUT, t, A');
  const bad = importVerilog(faulty, 'packages');
  await paired.save({ id, revision: 2, project: { ir: bad.ir }, title: 'wrong' });
  const v3 = await paired.verifyDocument(id, { ...params, revision: 3 });
  const { comparison, proof, locations } = v3.verification;
  assert.equal(proof.status, 'UNMATCHED');
  assert.deepEqual(comparison.counterexample, audited.counterexamples.nand);
  assert.equal(locations[0].driver, 'U2.A');
  assert.equal(locations[0].pins.Y, '3');
  assert.equal(locations[0].net, 'COUT');
  // With distinct decompositions only the output connection can be named.
  assert.equal(v3.verification.changedInput, undefined);
  const compared = await paired.verifyDocument(id, {
    ...params,
    revision: 3,
    reference: v2.source,
  });
  assert.deepEqual(compared.verification.changedInput, {
    component: 'U2',
    pin: '2',
    driver: 'U2.A',
    driverLine: 16,
    net: 'A',
    expected: { signal: 'U1_A', value: 1 },
    observed: { signal: 'A', value: 0 },
  });
  const multiple = await paired.verifyDocument(id, {
    ...params,
    revision: 3,
    reference: v2.source.replace('U1_D, U1_B, U1_C', 'U1_D, U1_C, U1_B'),
  });
  assert.equal(multiple.verification.comparison.status, 'FAIL');
  assert.equal(multiple.verification.changedInput, undefined);
  assert.match(v3.source.split('\n')[locations[0].driverLine - 1], /nand \(U2_A, U1_A, A\)/);
  const photo = {
    ...ir,
    source: { kind: 'photo' },
    read_status: 'author-confirmed',
    interpretation: { ...ir.interpretation, convention_verified: true },
  };
  await owner.save({ id, revision: 3, project: { ir: photo }, title: 'unreviewed' });
  await assert.rejects(paired.verifyDocument(id, { ...params, revision: 4 }), {
    code: 'IR_CONFIRMATION_UNVERIFIED',
  });
});

// Recompute the static portion of the three actual host sessions. The only
// values not derivable from the fixtures are runtime document and asset IDs.
for (const nand of [false, true])
  test('replay archived DSH revisions for ' + (nand ? 'two packages' : 'gates'), async () => {
    const prefix = 'verification/' + (nand ? 'chips' : 'gates') + '/';
    const receipt = JSON.parse(text(prefix + 'verification.json'));
    const original = text(nand ? 'dsh/half-nand.v' : 'examples/half.v');
    const reference = text((nand ? 'dsh/nand' : 'dsh') + '/structural.v');
    const faulty = nand
      ? original.replace('COUT, t, t', 'COUT, t, A')
      : original.replace('A ^ B', 'A & B');
    const id = receipt.original.binding.document.id;
    assert.match(id, /^[a-f0-9-]{36}$/);
    assert.equal(receipt.stale, 'REVISION_CONFLICT');
    for (const revision of [3, 4]) {
      const diagram = importVerilog(
        revision === 3 ? original : faulty,
        nand ? 'packages' : 'gates',
      );
      const { source, verification } = await request(diagram, 'structural', reference);
      verification.binding.document = { id, revision };
      assert.equal(source, revision === 3 ? reference : text(prefix + 'fault.v'));
      assert.deepEqual(verification, revision === 3 ? receipt.original : receipt.failure);
    }
    assert.deepEqual(
      receipt.failure.comparison.counterexample,
      audited.counterexamples[nand ? 'nand' : 'dsh'],
    );
    assert.equal(receipt.pin, nand ? 'U2.2' : 'G1.Y');
  });

test('replay SiYuan receipts from before and after opening, rotating and saving the note', async () => {
  const { checks, disagreement, plugin } = JSON.parse(text('verification/note/verification.json'));
  const {
    assets,
    exports,
    plugin: entry,
    staleSave,
  } = JSON.parse(text('verification/note/result.json'));
  assert.equal(plugin, entry);
  assert.equal(staleSave, 'cancelled');
  const original = text('examples/mixed.v');
  const diagram = importVerilog(original, 'gates');
  assert.equal(checks.length, 4);
  for (const [i, report] of [...checks, disagreement].entries()) {
    const ref =
      i < 2 ? original : i === 4 ? original.replace('and (Y,r,s)', 'and (Y,r,C)') : undefined;
    const style = i === 4 ? 'structural' : exports[i].style;
    const { verification, source } = await request(diagram, style, ref);
    assert.equal(sha(source), exports[i === 4 ? 3 : i].sha256);
    if (i < 4) assert.match(report.binding.view.draft, /^[a-f0-9-]{36}$/);
    const asset =
      i < 2 ? undefined : assets[i === 4 ? 1 : 0].source.split('/').at(-1).split('.')[0];
    verification.binding.view = {
      ...(asset && { asset }),
      ...(i < 4 && { draft: report.binding.view.draft }),
    };
    assert.deepEqual(verification, report);
  }
  assert.equal(disagreement.comparison.status, 'FAIL');
  assert.equal(disagreement.proof.status, 'MATCHED');
  assert.equal(disagreement.locations[0].driver, 'G5');
});
