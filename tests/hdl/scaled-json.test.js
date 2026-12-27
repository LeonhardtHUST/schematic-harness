import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { candidate } from '../../packages/hdl/proof.js';

const read = (name) =>
  readFileSync(new URL('../../docs/evidence/hdl/' + name, import.meta.url), 'utf8');
const report = JSON.parse(read('scaled-json/report.json'));
const scaled = JSON.parse(read('scaled/report.json'));

test('the raw JSON proofs consume the exact candidates and HDL from the cone proofs', () => {
  assert.deepEqual(report.axioms, []);
  assert.equal(report.goals.length, 11);
  assert.ok(report.goals.includes('ScaledText.complete'));
  assert.ok(report.goals.includes('ScaledAudit.binding'));
  assert.deepEqual(report.rejected, ['stale file', 'ignored field']);
  assert.equal(report.receipts.length, 2);
  for (const [file, reference, inputs, bytes] of [
    ['neighbors.v', 'swapped.v', 24, 18717],
    ['cascade.v', undefined, 128, 45956],
  ]) {
    const files = candidate(
      read('scaled/' + file),
      undefined,
      reference && read('scaled/' + reference),
    );
    const original = scaled.cases.find((row) => row.file === file && row.reference === reference);
    const proof = report.receipts.find((row) => row.inputs === inputs);
    assert.equal(original.complete, true);
    assert.equal(proof.bytes, bytes);
    assert.equal(Buffer.byteLength(files['candidate.json']), bytes);
    assert.equal(proof.reference, !!reference);
    assert.equal(proof.gates, original.gates);
    for (const [name, text] of Object.entries(files)) {
      assert.equal(proof.hashes[name], original.hashes[name]);
      assert.equal(proof.hashes[name], createHash('sha256').update(text).digest('hex'));
    }
  }
  for (const [name, digest] of Object.entries(report.hashes)) {
    if (name in scaled.modules) assert.equal(digest, scaled.modules[name]);
    else {
      const path =
        name === 'lean-toolchain'
          ? name
          : (name === 'Encoded.lean' ? 'physical/' : 'scaled-json/') + name;
      const data = readFileSync(new URL('../../formal/lean/' + path, import.meta.url));
      assert.equal(digest, createHash('sha256').update(data).digest('hex'));
    }
  }
});
