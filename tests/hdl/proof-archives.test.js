import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { candidate } from '../../packages/hdl/proof.js';
import { atInterface } from '../../packages/hdl/interface.js';
import { importVerilog } from '../../packages/hdl/import.js';
import { emitVerilog } from '../../packages/hdl/index.js';
import { checkPackage } from '../../packages/logic-devices/index.js';
import { verifyExport } from '../../packages/hdl/verification.js';

const dir = new URL('../../docs/evidence/hdl/frontend/', import.meta.url);
const text = (file) => readFileSync(new URL(file, dir), 'utf8');
const json = (file) => JSON.parse(text(file));
const hash = (value) => createHash('sha256').update(value).digest('hex');
const report = json('report.json');
function check(file, source, diagram, reference) {
  const proof = json(file + '.proof.json');
  const data = candidate(source, diagram, reference);
  assert.equal(proof.format, 'hdl-proof/1');
  assert.equal(proof.lean, report.lean);
  assert.deepEqual(proof.goals, report.goals);
  assert.deepEqual(proof.axioms, []);
  assert.equal(proof.source, source);
  assert.equal(proof.reference, reference ?? null);
  assert.deepEqual(proof.candidate, JSON.parse(data['candidate.json']));
  const hashes = { ...report.hashes };
  for (const [name, value] of Object.entries(data)) hashes[name] = hash(value);
  assert.deepEqual(proof.hashes, hashes);
}
function emit({ ir, contract }, style) {
  const { logic, origins } = checkPackage(ir, contract);
  return { logic, origins, ...emitVerilog(logic, { style }) };
}

test('the recorded Linux, Windows and reviewed draft proofs bind the front end and actual downloads', () => {
  for (const [name, digest] of Object.entries(report.hashes))
    if (name.endsWith('.lean')) {
      assert.equal(
        hash(readFileSync(new URL('../../formal/lean/frontend/' + name, import.meta.url))),
        digest,
      );
    }
  const user = text('user.v');
  for (const [name, mode, style] of [
    ['saved', 'gates', 'structural'],
    ['edge', 'packages', 'assign'],
  ]) {
    const data = emit(importVerilog(user, mode), style);
    check(name, data.source, atInterface(data), user);
    if (name === 'edge') assert.equal(hash(data.source), json('windows.json').proof);
  }
  const reviewed = emit(
    { ir: json('../../multistage/adder/input.ir.json'), contract: json('../adder/interface.json') },
    'assign',
  );
  check('review', reviewed.source, atInterface(reviewed), '\uFEFF' + text('../adder/assign.v'));
});
for (const nand of [false, true])
  test(
    'native DSH checks the saved revision and excludes a mismatched reference for ' +
      (nand ? 'chips' : 'gates'),
    () => {
      const folder = nand ? 'dsh-chips/' : 'dsh-gates/';
      const result = json(folder + 'result.json');
      const saved = json(folder + 'verification.json');
      assert.equal(saved.clientHash, result.clientHash);
      assert.equal(saved.pin, nand ? 'U2.2' : 'G1.Y');
      const input = text(nand ? '../dsh/half-nand.v' : '../examples/half.v');
      assert.equal(hash(input), result.source);
      const mode = nand ? 'packages' : 'gates';
      const first = importVerilog(input, mode);
      const style = 'structural';
      const reference = emit(first, style).source;
      const bad = nand
        ? input.replace('COUT, t, t', 'COUT, t, A')
        : input.replace('A ^ B', 'A & B');
      for (const rev of [3, 4]) {
        const circuit = rev === 3 ? first : importVerilog(bad, mode);
        const data = emit(circuit, style);
        const verification = verifyExport(data, circuit.ir, first.contract, style, reference);
        verification.binding.document = { id: saved.original.binding.document.id, revision: rev };
        assert.deepEqual(verification, rev === 3 ? saved.original : saved.failure);
        assert.equal(verification.comparison.status, rev === 3 ? 'PASS' : 'FAIL');
        check(
          folder + 'r' + rev,
          data.source,
          atInterface(data),
          rev === 3 ? reference : undefined,
        );
      }
      const pair = text('pair.v');
      const aliased = importVerilog(pair, mode);
      const data = emit(aliased, style);
      const fault = verifyExport(
        data,
        aliased.ir,
        aliased.contract,
        style,
        pair.replace('nand (', 'and ('),
      );
      fault.binding.document = { id: saved.original.binding.document.id, revision: 5 };
      assert.deepEqual(fault, json(folder + 'alias.json'));
      assert.deepEqual(
        fault.locations.map((l) => [l.output, l.component + '.' + l.pins.Y]),
        ['Y', 'Z'].map((name) => [name, nand ? 'U1.3' : 'G1.Y']),
      );
      check(folder + 'r5', data.source, atInterface(data));
    },
  );
test('explicit null diagrams and empty paths never degrade into a successful proof of self-readback', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'proof-arguments-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const output = join(root, 'result.json'),
    input = join(root, 'source.v'),
    empty = join(root, 'diagram.json');
  writeFileSync(input, text('user.v'));
  writeFileSync(empty, 'null');
  for (const [key, value] of [
    ['--diagram', empty],
    ['--diagram', ''],
    ['--reference', ''],
  ]) {
    const result = spawnSync(
      process.execPath,
      ['scripts/hdl-prove.mjs', input, output, key, value],
      { encoding: 'utf8', env: { ...process.env, SCHEMATIC_LEAN: join(root, 'must-not-run') } },
    );
    assert.ifError(result.error);
    assert.equal(result.status, 2);
    assert.equal(JSON.parse(result.stderr).status, 'UNKNOWN');
    assert.doesNotMatch(result.stderr, /must-not-run/);
    assert.ok(!existsSync(output));
  }
});
