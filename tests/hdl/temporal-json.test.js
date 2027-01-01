import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { input, prepare } from '../../formal/lean/temporal-json/candidate.mjs';
import { readSequential } from '../../packages/hdl/sequential.js';
import { topologicalNodes } from '../../packages/logic/index.js';

const evidence = (name) =>
  readFileSync(new URL('../../docs/evidence/hdl/' + name, import.meta.url), 'utf8');
const report = (name) => JSON.parse(evidence(name + '.json'));
const hash = (text) => createHash('sha256').update(text).digest('hex');
const source = evidence('registers/capture.sv');
const base = report('temporal-json/report');

test('kernel receipts cover compact scalar and indented vector JSON independently of hint parsing', () => {
  assert.deepEqual(base.axioms, []);
  assert.equal(base.goals.length, 14);
  for (const goal of [
    'Temporal.lossless',
    'Temporal.exactDecode',
    'Temporal.traces',
    'TemporalProof.correct',
    'TemporalAudit.raw',
    'TemporalAudit.readIR',
  ])
    assert.ok(base.goals.includes(goal));
  assert.deepEqual(base.rejected, [
    'duplicate key',
    'missing key',
    'unknown field',
    'wrong bit',
    'invalid width',
    'wrong bit index',
    'trailing input',
    'duplicate parameter',
    'stale valid file',
    'weakened target',
  ]);
  for (const [i, file] of ['sequential/counter.sv', 'registers/capture.sv'].entries()) {
    const { ir, parameters } = readSequential(evidence(file), { vector: !!i });
    const encode = (v) => (i ? JSON.stringify(v, null, 2) + '\n' : JSON.stringify(v));
    const irText = encode(ir),
      paramText = encode(parameters ?? {});
    const { summary } = prepare(irText, paramText);
    assert.deepEqual(base.receipts[i], {
      ...summary,
      hashes: { 'sequential.json': hash(irText), 'parameters.json': hash(paramText) },
    });
  }
});

test('the indexed parser binds the same scalar and vector plus a net named logic', () => {
  const indexed = report('temporal-json/indexed');
  for (const field of ['version', 'goals', 'axioms']) assert.deepEqual(indexed[field], base[field]);
  const hashes = { ...base.hashes };
  delete hashes['ReadTemporal.lean'];
  delete hashes['TemporalProof.lean'];
  for (const name of ['ArtifactReader', 'ArtifactChunks', 'ArtifactTemporal']) {
    const file = name + '.lean';
    hashes[file] = hash(
      readFileSync(new URL('../../formal/lean/artifact-json/' + file, import.meta.url)),
    );
  }
  assert.deepEqual(indexed.hashes, hashes);
  const { ir } = readSequential(source, { vector: true });
  const input = JSON.stringify(ir, null, 2).replaceAll('"en"', '"logic"') + '\n';
  const { summary } = prepare(input);
  assert.deepEqual(indexed.receipts, [
    ...base.receipts,
    { ...summary, hashes: { 'sequential.json': hash(input), 'parameters.json': hash('{}') } },
  ]);
  assert.deepEqual(
    indexed.rejected.toSorted(),
    [...base.rejected, 'stale register inputs', 'missing register reset'].sort(),
  );
});

test('the exact W=8 CLI files coincide with the SV and physical pin proofs', () => {
  const wide = report('temporal-json/capture8');
  for (const field of ['version', 'goals', 'axioms', 'hashes'])
    assert.deepEqual(wide[field], base[field]);
  const { ir, parameters } = readSequential(source, { vector: true, parameters: { W: 8 } });
  ir.core.logic.nodes = topologicalNodes(ir.core.logic);
  const text = JSON.stringify(ir, null, 2) + '\n';
  assert.equal(Buffer.byteLength(text), 21103);
  const hashes = {
    'sequential.json': hash(text),
    'parameters.json': hash(JSON.stringify(parameters, null, 2) + '\n'),
  };
  assert.deepEqual(hashes, wide.receipts[0].hashes);
  const sv = report('sv-frontend/capture8').receipts[0];
  for (const name of Object.keys(hashes)) assert.equal(hashes[name], sv.hashes[name]);
  assert.equal(
    hashes['sequential.json'],
    report('sequential-diagram/capture8').receipts[0].hashes['sequential.json'],
  );
});

test('preflight preserves CRLF and rejects ambiguous or invalid files before Lean', (t) => {
  const d = mkdtempSync(join(tmpdir(), 'temporal-json-test-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  const { ir } = readSequential(source, { vector: true });
  const text = JSON.stringify(ir, null, 2).replaceAll('\n', '\r\n') + '\r\n';
  const file = join(d, 'sequential.json');
  writeFileSync(file, text);
  const result = input(['--check', file]);
  assert.deepEqual(result.files, { 'sequential.json': text, 'parameters.json': '{}' });
  for (const bad of ['{"W":1,"W":2}', '{"W":-1}', '{"W":65536}', '[]', 'null'])
    assert.throws(() => prepare(text, bad));
  assert.throws(() => prepare(text.replace('"width": 1', '"width": 2')));
  assert.throws(() => prepare(text.replace('"ports":', '"ports": [], "ports":')));
  assert.throws(() => input(['--check', d]), /regular file/);
  writeFileSync(file, Buffer.from([0xff]));
  assert.throws(() => input(['--check', file]), /encoded data|utf-8/i);
});

test('the joint theorem uses the same SV module, schedules, parameter file and JSON as the separate proofs', () => {
  const linked = report('temporal-json/source');
  const sv = report('sv-frontend/report');
  const sourceReceipt = sv.receipts.find(({ module }) => module === 'capture');
  const jsonReceipt = base.receipts.find(({ module }) => module === 'capture');
  assert.deepEqual(linked.axioms, []);
  assert.deepEqual(linked.rejected, ['different reset polarity in JSON and SV proofs']);
  assert.equal(linked.goals.length, 8);
  assert.ok(linked.goals.includes('TemporalLink.correct'));
  assert.ok(linked.goals.includes('TemporalLink.machine'));
  assert.deepEqual(linked.receipts, [sourceReceipt]);
  for (const [name, digest] of Object.entries(jsonReceipt.hashes))
    assert.equal(linked.receipts[0].hashes[name], digest);
  for (const [name, digest] of Object.entries(linked.hashes)) {
    if (name === 'TemporalLink.lean') {
      assert.equal(
        digest,
        hash(
          readFileSync(
            new URL('../../formal/lean/temporal-json/TemporalLink.lean', import.meta.url),
          ),
        ),
      );
    } else {
      assert.equal(digest, base.hashes[name] ?? sv.hashes[name]);
      if (base.hashes[name] && sv.hashes[name]) assert.equal(base.hashes[name], sv.hashes[name]);
    }
  }
});
