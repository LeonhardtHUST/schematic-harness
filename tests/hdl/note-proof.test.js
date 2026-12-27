import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { importVerilog } from '../../packages/hdl/import.js';
import { atInterface } from '../../packages/hdl/interface.js';
import { candidate } from '../../packages/hdl/proof.js';
import { createOperations } from '../../packages/protocol/operations.js';

const root = new URL('../../docs/evidence/hdl/frontend/note/', import.meta.url);
const json = (file) => JSON.parse(readFileSync(new URL(file, root), 'utf8'));
const sha = (text) => createHash('sha256').update(text).digest('hex');

// Rebuild the proof inputs from the note fixture, independently of Lean availability.
test('SiYuan proves an uncatalogued export and excludes the conflicting reference after saving', async () => {
  const { proofs, assets } = json('result.json');
  const { checks, disagreement } = json('verification.json');
  const source = readFileSync(new URL('../../examples/mixed.v', root), 'utf8').replace(
    'module mixed(',
    'module note_mixed(',
  );
  const { ir, contract } = importVerilog(source, 'gates');
  assert.deepEqual(
    proofs.map((p) => p.name),
    ['note', 'note-only'],
  );
  assert.ok(checks[1].binding.view.draft);
  assert.equal(
    assets[1].source,
    'assets/schematic-harness/' + disagreement.binding.view.asset + '.schematic.json',
  );
  for (const [i, receipt] of [checks[1], disagreement].entries()) {
    const reference = i ? source.replace('and (Y,r,s)', 'and (Y,r,C)') : source;
    const { data } = await createOperations({}).operate({
      action: 'verilog',
      ir,
      options: { contract, style: 'structural', verify: { reference } },
    });
    data.verification.binding.view = receipt.binding.view;
    assert.deepEqual(data.verification, receipt);
    assert.equal(receipt.proof.status, 'UNMATCHED');
    assert.equal(receipt.comparison.status, i ? 'FAIL' : 'PASS');
    assert.equal(proofs[i].status, 'PROVED');
    assert.equal(proofs[i].scope, i ? 'diagram-export' : 'diagram-export-reference');
    assert.equal(proofs[i].reference, sha(reference));
    assert.equal(proofs[i].source, sha(data.source));
    const proof = json(proofs[i].name + '.proof.json');
    assert.equal(proof.source, data.source);
    assert.equal(proof.reference, i ? null : source);
    const files = candidate(data.source, atInterface(data), i ? undefined : source);
    assert.deepEqual(proof.candidate, JSON.parse(files['candidate.json']));
    for (const [name, value] of Object.entries(files)) assert.equal(proof.hashes[name], sha(value));
  }
});
