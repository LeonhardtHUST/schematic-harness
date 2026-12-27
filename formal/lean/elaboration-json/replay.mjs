import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expected, kernel, temporalModules } from '../temporal-json/kernel.mjs';
import { input, prepare } from './candidate.mjs';

const args = process.argv.slice(2);
function fixtures() {
  const source = readFileSync(
    new URL('../../../docs/evidence/hdl/elaboration/choose.v', import.meta.url),
    'utf8',
  );
  return [
    prepare(source, 'choose', { MODE: 1 }),
    prepare('// 说明, "\\",\t预览 🧪\r\n' + source, 'choose', { MODE: 0, W: 2 }, undefined, true),
  ];
}
const cases = args.length ? [input(args)] : fixtures();
const modules = [
  ...temporalModules,
  ...['HierarchySyntax', 'Parameters', 'Elaborate', 'Soundness', 'Packed'].map(
    (m) => '../elaboration/' + m,
  ),
  'Witness',
];
const goals = [
  'Temporal.lossless',
  'Temporal.done',
  'Witness.full',
  'Witness.exactDecode',
  'Witness.exactGraph',
  'Witness.unique',
  'Hierarchy.Design.verified',
  'WitnessProof.witness',
  'WitnessProof.logic',
  'WitnessProof.correct',
  'WitnessAudit.binding',
];
const dir = mkdtempSync(join(tmpdir(), 'lean-elaboration-json-'));
const { write, sha, lean, compile, build } = kernel(dir);
function prove({ files, summary }) {
  for (const [name, text] of Object.entries(files)) write(name, text);
  compile('CheckDesign');
  compile('WitnessProof');
  assert.equal(lean(['WitnessAudit.lean']), expected(goals));
  return {
    ...summary,
    hashes: Object.fromEntries(Object.keys(files).map((name) => [name, sha(name)])),
  };
}

function negative() {
  const receipts = [];
  const files = cases[0].files;
  const witness = files['elaboration.json'];
  const logic = files['logic.json'];
  // The kernel checks malformed texts directly, before either JSON library.
  for (const [label, a, b] of [
    [
      'duplicate field',
      witness.replace('"top":', '"top":"choose","top":'),
      logic.replace('"width":', '"width":1,"width":'),
    ],
    [
      'unknown field',
      witness.replace('{"version":', '{"other":0,"version":'),
      logic.replace('{"ir_version":', '{"other":0,"ir_version":'),
    ],
    [
      'missing field',
      witness.replace('"top":"choose",', ''),
      logic.replace('"width":1', '"other":1'),
    ],
    ['trailing input', witness + '[]', logic + '[]'],
    [
      'duplicate parameter and wrong width',
      witness.replace('"MODE":1', '"MODE":1,"MODE":1'),
      logic.replace('"width":1', '"width":2'),
    ],
  ]) {
    assert.notEqual(a, witness);
    assert.notEqual(b, logic);
    write('elaboration.json', a);
    write('logic.json', b);
    assert.equal(lean(['RejectWitness.lean']), expected(['rejectsWitness', 'rejectsGraph']));
    receipts.push(label);
  }
  // The archived checker does not compare the embedded source to source.v.
  // Rebuild it successfully, then require the new witness theorem to fail.
  for (const [name, text] of Object.entries(files)) write(name, text);
  write('elaboration.json', witness.replace('"source":"', '"source":" '));
  compile('CheckDesign');
  assert.match(lean(['WitnessProof.lean'], 1), /type mismatch, 'WitnessProof\.witness'/);
  receipts.push('embedded source mismatch');
  return receipts;
}
try {
  const { version, hashes } = build(import.meta.url, modules, [
    '../elaboration/CheckDesign',
    'WitnessProof',
    'WitnessAudit',
    'RejectWitness',
  ]);
  const receipts = cases.map(prove);
  const rejected = args.length ? undefined : negative();
  console.log(JSON.stringify({ version, goals, axioms: [], receipts, rejected, hashes }, null, 2));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
