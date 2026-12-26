import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { prepare } from '../../formal/lean/sv-frontend/candidate.mjs';

const replay = fileURLToPath(new URL('../../formal/lean/sv-frontend/replay.mjs', import.meta.url));
const source = `// 用户的独立样例
module lane #(parameter W=2)(input logic clock, rst, input logic [W+1:2] d,
  output logic [0:W-1] z);
  logic [0:W-1] hold;
  assign hold = d[W+1:2] ^ ~z;
  always_ff @(negedge clock or posedge rst)
    if (rst) z <= '1;
    else z <= hold;
endmodule
`;
function example(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sv-user-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = (name) => join(dir, name);
  const check = path('user design.sv');
  writeFileSync(check, source);
  const opts = { check, vector: true, param: ['W=2'] };
  const original = prepare(opts, path('generated'));
  const ir = path('generated/sequential.json');
  return { path, opts, original, ir };
}
test('arbitrary CLI artifacts are bound to original UTF-8 bytes, overrides and exact JSON on disk', (t) => {
  const { path, opts, original, ir } = example(t);
  assert.equal(original.files['source.sv'], source);
  assert.equal(original.files['sequential.json'], readFileSync(ir, 'utf8'));
  assert.equal(
    original.files['parameters.json'],
    readFileSync(path('generated/parameters.json'), 'utf8'),
  );
  const hints = JSON.parse(original.files['hints.json']);
  assert.deepEqual(hints.overrides, [{ name: 'W', value: 2 }]);
  assert.deepEqual(hints.tokens.slice(0, 5), ['module', 'lane', '#', '(', 'parameter']);
  assert.ok(hints.tokens.includes("'1"));
  assert.deepEqual(prepare({ ...opts, ir }), original);
  // A well-formed mismatch must reach the independent proof intact.
  const changed = JSON.parse(original.files['sequential.json']);
  changed.core.clock.edge = 'posedge';
  const raw = JSON.stringify(changed);
  writeFileSync(ir, raw);
  assert.equal(prepare({ ...opts, ir }).files['sequential.json'], raw);
  writeFileSync(ir, '{"core":1,"core":2}');
  assert.throws(() => prepare({ ...opts, ir }), /Invalid or oversized JSON document/);
  assert.throws(() => prepare({ ...opts, ir, param: ['W=2', 'W=2'] }), /repeated/);
  assert.throws(() => prepare({ ...opts, ir, vector: false }), /requires/);
  writeFileSync(opts.check, Buffer.from([0xff]));
  assert.throws(() => prepare({ ...opts, ir }), /encoded data|utf-8/i);
});

test('the W=8 source proof and the independent register proof consume the same CLI artifacts', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'sv-registers-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = (file) => fileURLToPath(new URL('../../docs/evidence/hdl/' + file, import.meta.url));
  const read = (file) => JSON.parse(readFileSync(path(file), 'utf8'));
  const wide = read('sv-frontend/capture8.json');
  const base = read('sv-frontend/report.json');
  const bank = read('registers/report.json');
  for (const field of ['version', 'goals', 'hashes', 'axioms'])
    assert.deepEqual(wide[field], base[field]);
  const { files, summary } = prepare(
    { check: path('registers/capture.sv'), vector: true, param: ['W=8'] },
    join(dir, 'candidate'),
  );
  const hashes = Object.fromEntries(
    Object.entries(files).map(([file, text]) => [
      file,
      createHash('sha256').update(text).digest('hex'),
    ]),
  );
  assert.deepEqual(wide.receipts, [{ ...summary, hashes }]);
  assert.equal(hashes['source.sv'], bank.hashes['capture.sv']);
  for (const file of ['parameters.json', 'sequential.json'])
    assert.equal(hashes[file], bank.hashes['W8/' + file]);
});

test(
  'Lean independently verifies an uncatalogued file and refuses a valid IR with a stale edge',
  { skip: process.env.SCHEMATIC_TEST_PROOF !== '1', timeout: 420000 },
  (t) => {
    const { opts, ir } = example(t);
    const prove = () =>
      JSON.parse(
        execFileSync(
          process.execPath,
          [replay, '--check', opts.check, '--vector', '--param', 'W=2', '--ir', ir],
          { encoding: 'utf8', timeout: 200000, stdio: ['ignore', 'pipe', 'pipe'] },
        ),
      );
    const result = prove();
    assert.deepEqual(result.axioms, []);
    assert.ok(result.goals.includes('SVProof.correct'));
    assert.equal(result.receipts.length, 1);
    const row = result.receipts[0];
    assert.equal(row.module, 'lane');
    assert.equal(row.registers, 2);
    assert.deepEqual(row.clock, { edge: 'negedge', name: 'clock' });
    const altered = JSON.parse(readFileSync(ir, 'utf8'));
    altered.core.clock.edge = 'posedge';
    writeFileSync(ir, JSON.stringify(altered));
    assert.throws(
      prove,
      (error) => error.status === 1 && /SVEvidence\.lean.*type mismatch/s.test(error.stderr),
    );
  },
);
