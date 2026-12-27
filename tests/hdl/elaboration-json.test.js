import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { input } from '../../formal/lean/elaboration-json/candidate.mjs';
import { readHierarchy } from '../../packages/hdl/read-hierarchy.js';

const path = (name) => new URL('../../docs/evidence/hdl/' + name, import.meta.url);
const report = (name) => JSON.parse(readFileSync(path(name + '.json'), 'utf8'));
const source = readFileSync(path('elaboration/choose.v'), 'utf8');
const digest = (text) => createHash('sha256').update(text).digest('hex');

test('the witness parser binds both generate branches and the exact embedded UTF-8 source', () => {
  const base = report('elaboration-json/report');
  assert.deepEqual(base.axioms, []);
  assert.equal(base.goals.length, 11);
  for (const goal of [
    'Witness.exactDecode',
    'Witness.exactGraph',
    'Hierarchy.Design.verified',
    'WitnessProof.correct',
    'WitnessAudit.binding',
  ])
    assert.ok(base.goals.includes(goal));
  assert.deepEqual(base.rejected, [
    'duplicate field',
    'unknown field',
    'missing field',
    'trailing input',
    'duplicate parameter and wrong width',
    'embedded source mismatch',
  ]);
  assert.equal(base.receipts.length, 2);
  for (const [i, record] of base.receipts.entries()) {
    const src = i ? '// 说明, "\\",\t预览 🧪\r\n' + source : source;
    const parameters = i ? { MODE: 0, W: 2 } : { MODE: 1 };
    const { logic, witness } = readHierarchy(src, { top: 'choose', parameters, witness: true });
    const encode = (v) => (i ? JSON.stringify(v, null, 2) + '\n' : JSON.stringify(v));
    assert.deepEqual(record.parameters, parameters);
    assert.deepEqual(record.hashes, {
      'source.v': digest(src),
      'logic.json': digest(encode(logic)),
      'elaboration.json': digest(encode(witness)),
    });
  }
});

test('CLI files in the old hierarchy proof and independent parser have identical digests', () => {
  const base = report('elaboration-json/report');
  const original = report('elaboration/report').checks.find((row) => row.parameters?.MODE === 1);
  const current = report('elaboration-json/choose');
  for (const field of ['version', 'axioms', 'goals', 'hashes'])
    assert.deepEqual(current[field], base[field]);
  assert.deepEqual(current.receipts[0].hashes, {
    'source.v': original.source,
    'elaboration.json': original.witness,
    'logic.json': original.logic,
  });
});

test('preflight keeps exact file text and rejects duplicate or inconsistent overrides, bodies and gates', (t) => {
  const d = mkdtempSync(join(tmpdir(), 'elaboration-json-test-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  const src = join(d, 'source.v'),
    file = join(d, 'elaboration.json'),
    ir = join(d, 'logic.json');
  const { logic, witness } = readHierarchy(source, {
    top: 'choose',
    parameters: { MODE: 1 },
    witness: true,
  });
  const args = ['--check', src, d, 'choose', '--param', 'MODE=1'];
  const text = JSON.stringify(witness, null, 2) + '\r\n';
  writeFileSync(src, source);
  writeFileSync(file, text);
  writeFileSync(ir, JSON.stringify(logic));
  assert.equal(input(args).files['elaboration.json'], text);
  assert.throws(() => input([...args, '--param', 'MODE=0']), /repeated/);
  assert.throws(() => input(args.slice(0, -2)));
  writeFileSync(file, text.replace('"top":', '"top":"choose","top":'));
  assert.throws(() => input(args), /Invalid or oversized JSON document/);
  writeFileSync(file, JSON.stringify({ ...witness, source: ' ' + source }));
  assert.throws(() => input(args));
  writeFileSync(file, text);
  logic.nodes[0].op = 'xor';
  writeFileSync(ir, JSON.stringify(logic));
  assert.throws(() => input(args));
});
