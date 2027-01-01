import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { temporalGoals as goals } from '../../../packages/hdl/design-binding.js';
import { expected, kernel, temporalModules } from './kernel.mjs';
import { readSequential } from '../../../packages/hdl/sequential.js';
import { input, prepare } from './candidate.mjs';

function fixture(path, vector, pretty) {
  const source = readFileSync(
    new URL('../../../docs/evidence/hdl/' + path + '.sv', import.meta.url),
    'utf8',
  );
  const { ir, parameters } = readSequential(source, { vector });
  const encode = (value) =>
    pretty ? JSON.stringify(value, null, 2) + '\n' : JSON.stringify(value);
  return prepare(encode(ir), encode(parameters ?? {}));
}

const args = process.argv.slice(2);
const indexed = args[0] === '--indexed';
if (indexed) args.shift();
const cases = args.length
  ? [input(args)]
  : [fixture('sequential/counter', false, false), fixture('registers/capture', true, true)];
if (indexed && !args.length) {
  // This is an IR net name, not a SystemVerilog identifier. A value called
  // "logic" before the graph must not be mistaken for the "logic" key.
  const shadow = cases[1].files['sequential.json'].replaceAll('"en"', '"logic"');
  cases.push(prepare(shadow));
}
const dir = mkdtempSync(join(tmpdir(), 'lean-temporal-'));
const { path, write, sha, lean, compile, build } = kernel(dir);
function prove({ files, summary }) {
  for (const [name, text] of Object.entries(files)) write(name, text);
  compile('TemporalProof');
  assert.equal(lean(['TemporalAudit.lean']), expected(goals));
  return {
    ...summary,
    hashes: Object.fromEntries(Object.keys(files).map((name) => [name, sha(name)])),
  };
}

// Run these malformed inputs directly through the kernel, bypassing
// parseUniqueJson, the JS schema and the Lean.Json hint reader.
function negative() {
  const ir = cases[0].files['sequential.json'];
  const wide = cases[1].files['sequential.json'];
  const rejected = [];
  for (const [label, text, params = '{}'] of [
    ['duplicate key', ir.replace('"edge":', '"edge":"posedge","edge":')],
    ['missing key', ir.replace('"edge":"negedge",', '')],
    ['unknown field', ir.replace('{"ir_version":', '{"extra":0,"ir_version":')],
    ['wrong bit', ir.replace('"active":1', '"active":2')],
    ['invalid width', wide.replace('"width": 1', '"width": 2')],
    ['wrong bit index', wide.replace('"index": null', '"index": 1')],
    ['trailing input', ir + '{}'],
    ['duplicate parameter', ir, '{"W":1,"W":2}'],
  ]) {
    assert.ok((text !== ir && text !== wide) || params !== '{}', label);
    write('sequential.json', text);
    write('parameters.json', params);
    assert.equal(lean(['Rejected.lean']), expected(['rejected']));
    rejected.push(label);
  }
  const { files } = cases.at(-1);
  const original = files['sequential.json'];
  for (const [name, text] of Object.entries(files)) write(name, text);
  if (indexed) {
    const changed = JSON.parse(original);
    const [a, b] = changed.core.registers;
    assert.notEqual(a.next, b.next);
    [a.next, b.next] = [b.next, a.next];
    const swapped = JSON.stringify(changed, null, 2) + '\n';
    prepare(swapped);
    write('sequential.json', swapped);
    const error = lean(['TemporalAudit.lean'], 1);
    assert.match(error, /frozen =/);
    assert.match(error, /legacyIR|readIR|decode frozen/);
    rejected.push('stale register inputs');
    delete changed.core.registers[0].reset;
    write('sequential.json', JSON.stringify(changed));
    assert.equal(lean(['Rejected.lean']), expected(['rejected']));
    rejected.push('missing register reset');
  }
  write('sequential.json', original + '\n');
  assert.match(lean(['TemporalAudit.lean'], 1), /type mismatch|expected to have type/);
  rejected.push('stale valid file');
  write('sequential.json', original);
  const honest = readFileSync(path('TemporalProof.lean'), 'utf8');
  const weak =
    honest.slice(0, honest.indexOf('theorem correct')) +
    'theorem correct : True := True.intro\nend TemporalProof\n';
  write('TemporalProof.lean', weak);
  compile('TemporalProof');
  assert.match(lean(['TemporalAudit.lean'], 1), /wrong target: TemporalProof.correct/);
  rejected.push('weakened target');
  return rejected;
}

try {
  const { version, hashes } = build(
    import.meta.url,
    indexed ? [...temporalModules, '../artifact-json/ArtifactChunks'] : temporalModules,
    ['TemporalProof', 'TemporalAudit', 'Rejected'],
    indexed
      ? {
          'ReadTemporal.lean': '../artifact-json/ArtifactReader.lean',
          'TemporalProof.lean': '../artifact-json/ArtifactTemporal.lean',
        }
      : {},
  );
  const receipts = cases.map(prove);
  const rejected = args.length ? undefined : negative();
  console.log(JSON.stringify({ version, goals, axioms: [], receipts, rejected, hashes }, null, 2));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
