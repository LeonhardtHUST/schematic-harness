import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { candidate } from '../../../packages/hdl/proof.js';
import { parseUniqueJson } from '../../../packages/core/json-text.js';
import { load } from '../temporal-json/candidate.mjs';
import { expected, kernel } from '../temporal-json/kernel.mjs';

const args = process.argv.slice(2);
const fixture = (name) =>
  readFileSync(new URL('../../../docs/evidence/hdl/scaled/' + name, import.meta.url), 'utf8');
function input() {
  if (args.length !== 2 || args[0] !== '--check') throw Error('Expected --check DIR');
  return Object.fromEntries(
    ['actual.v', 'reference.v', 'candidate.json'].map((n) => [n, load(join(args[1], n))]),
  );
}
const cases = args.length
  ? [input()]
  : [
      candidate(fixture('neighbors.v'), undefined, fixture('swapped.v')),
      candidate(fixture('cascade.v')),
    ];
const modules = [
  ...['Lexer', 'Grammar', 'Scalar', 'Equations', 'Equivalence', 'Validation', 'ReadArtifact'].map(
    (n) => '../frontend/' + n,
  ),
  '../physical/Encoded',
];
const targets = ['ScaledJSON', 'ScaledParts', 'ScaledCheck', 'ScaledAudit'];
const goals = [
  'Pins.exactText',
  'ScaledText.lossless',
  'ScaledText.same',
  'ScaledText.diagram',
  'ScaledText.tokens',
  'ScaledText.logic',
  'ScaledText.reference',
  'ScaledText.aligned',
  'ScaledText.checked',
  'ScaledText.complete',
  'ScaledAudit.binding',
];
const dir = mkdtempSync(join(tmpdir(), 'lean-scaled-json-'));
const { write, sha, lean, compile, build } = kernel(dir);
function prove(files) {
  const text = files['candidate.json'];
  const { actual, reference } = parseUniqueJson(text, 1_000_000);
  for (const [name, contents] of Object.entries(files)) write(name, contents);
  for (const target of targets.slice(0, -1)) compile(target);
  assert.equal(lean(['ScaledAudit.lean']), expected(goals));
  return {
    module: actual.logic.module,
    inputs: actual.logic.ports.filter((p) => p.direction === 'input').length,
    gates: actual.logic.nodes.length,
    reference: reference !== null,
    bytes: Buffer.byteLength(text),
    hashes: Object.fromEntries(Object.keys(files).map((n) => [n, sha(n)])),
  };
}
function negative() {
  const files = cases[1];
  write('candidate.json', files['candidate.json'] + '\n');
  assert.match(lean(['ScaledAudit.lean'], 1), /expected to have type|type mismatch/);
  // Even a fresh bundle parsed from a valid JSON object cannot ignore
  // extra fields. Use a small circuit so this exercises the same kernel target.
  const bad = candidate('module m(input A, B, output Y); assign Y = A ^ B; endmodule');
  bad['candidate.json'] = bad['candidate.json'].replace('{"diagram":', '{"extra":1,"diagram":');
  for (const [name, contents] of Object.entries(bad)) write(name, contents);
  compile('ScaledJSON');
  compile('ScaledParts');
  assert.match(lean(['ScaledCheck.lean'], 1), /type mismatch, 'ScaledText\.checked'/);
  return ['stale file', 'ignored field'];
}
try {
  const { version, hashes } = build(import.meta.url, modules, targets);
  const receipts = cases.map(prove);
  const rejected = args.length ? undefined : negative();
  console.log(JSON.stringify({ version, goals, axioms: [], receipts, rejected, hashes }, null, 2));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
