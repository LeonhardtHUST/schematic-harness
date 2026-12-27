import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { prepare } from '../sv-frontend/candidate.mjs';
import { expected, kernel, temporalModules } from './kernel.mjs';

const { values } = parseArgs({
  options: {
    check: { type: 'string' },
    vector: { type: 'boolean' },
    ir: { type: 'string' },
    param: { type: 'string', multiple: true },
  },
});
if (!values.check && Object.keys(values).length)
  throw Error('Expected --check FILE.sv [--vector] [--param W=3] [--ir sequential.json]');
const fixture = {
  check: fileURLToPath(new URL('../../../docs/evidence/hdl/registers/capture.sv', import.meta.url)),
  vector: true,
  param: ['W=3'],
};
const goals = [
  'SVProof.correct',
  'TemporalProof.evidence',
  'Temporal.traces',
  'TemporalLink.mode',
  'TemporalLink.machine',
  'TemporalLink.decoded',
  'TemporalLink.correct',
  'TemporalLink.binding',
];
const dir = mkdtempSync(join(tmpdir(), 'lean-sv-json-'));
const { path, write, sha, lean, compile, build } = kernel(dir);
try {
  const { files, summary } = prepare(values.check ? values : fixture, path('candidate'));
  for (const [name, text] of Object.entries(files)) write(name, text);
  const { version, hashes } = build(import.meta.url, temporalModules, [
    '../sv-frontend/SVEvidence',
    '../sv-frontend/SVProof',
    'TemporalProof',
    'TemporalLink',
  ]);
  for (const name of ['SVEvidence', 'SVProof', 'TemporalProof']) compile(name);
  assert.equal(lean(['TemporalLink.lean']), expected(goals));
  const receipts = [
    { ...summary, hashes: Object.fromEntries(Object.keys(files).map((name) => [name, sha(name)])) },
  ];
  let rejected;
  if (!values.check) {
    // Each proof can still succeed alone for a different valid IR. The
    // link must reject the pair before it can claim equal traces.
    const changed = JSON.parse(files['sequential.json']);
    changed.core.reset.active = 1 - changed.core.reset.active;
    write('sequential.json', JSON.stringify(changed));
    compile('TemporalProof');
    assert.match(lean(['TemporalLink.lean'], 1), /type mismatch, 'TemporalLink\.machine'/);
    rejected = ['different reset polarity in JSON and SV proofs'];
  }
  console.log(JSON.stringify({ version, goals, axioms: [], receipts, rejected, hashes }, null, 2));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
