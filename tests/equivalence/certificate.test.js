import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildCertificate, replayCertificate } from '../../packages/equivalence/certificate.js';
import { replayWitness } from '../../packages/equivalence/sat.js';
import { example } from '../../docs/evidence/hdl/certificate/examples.mjs';

const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const cli = fileURLToPath(new URL('../../scripts/hdl-compare.mjs', import.meta.url));
function check(t, left, right, ...opts) {
  const cwd = mkdtempSync(join(tmpdir(), 'logic-cover-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const file = (name) => join(cwd, 'archive', name);
  for (const [name, graph] of Object.entries({ left, right }))
    writeFileSync(join(cwd, name), JSON.stringify(graph));
  const r = spawnSync(process.execPath, [cli, ...opts, 'left', 'right', 'archive'], {
    cwd,
    encoding: 'utf8',
    timeout: 90000,
  });
  if (r.error) throw r.error;
  const result = read(file('result.json'));
  assert.equal(r.status, result.status === 'PASS' ? 0 : result.status === 'FAIL' ? 1 : 2, r.stderr);
  assert.deepEqual(result, JSON.parse(r.stdout));
  const has = result.status === 'PASS' && opts.includes('--certificate');
  assert.equal(existsSync(file('certificate.json')), has);
  if (has) {
    const proof = read(file('certificate.json'));
    assert.equal(replayCertificate(left, right, proof).status, 'PASS');
  } else assert.ok(!Object.hasOwn(result, 'certificate'));
  return result;
}

test('a 17-input conjunction has a compact cover under permutation, reassociation, NAND decomposition and aliasing', () => {
  for (const name of ['permuted', 'balanced']) {
    const { left, right } = example(name);
    const { status, certificate } = buildCertificate(left, right);
    assert.equal(status, 'PASS');
    assert.equal(certificate.tree.length, 35);
    assert.deepEqual(
      certificate.outputs,
      name === 'balanced' ? ['Y', 'alias', 'copy'] : ['Y', 'copy'],
    );
    assert.deepEqual(replayCertificate(left, right, certificate), {
      status: 'PASS',
      leaves: 18,
      depth: 17,
    });
  }
});

test('rejects hidden, incomplete, overlapping, unknown or reordered evidence', () => {
  const { left, right } = example('permuted');
  const { certificate } = buildCertificate(left, right);
  const tree = certificate.tree;
  const repeated = structuredClone(tree);
  repeated[2] = repeated[0];
  const bad = [
    null,
    {},
    { ...certificate, extra: 1 },
    { ...certificate, format: 'wrong' },
    { ...certificate, inputs: certificate.inputs.toReversed() },
    { ...certificate, outputs: ['Y'] },
    { ...certificate, right: certificate.left },
    ...[
      [0],
      [],
      [18, 0, 0],
      [1.5, 0, 0],
      repeated,
      tree.slice(1),
      [...tree, 0],
      Array(tree.length),
      Array(4096).fill(0),
    ].map((tree) => ({ ...certificate, tree })),
  ];
  let touched = false;
  bad.push({
    ...certificate,
    get tree() {
      touched = true;
      return tree;
    },
  });
  for (const c of bad) assert.equal(replayCertificate(left, right, c).status, 'UNKNOWN');
  assert.equal(touched, false);
});

test('evidence for a valid pair cannot certify a changed gate or a shared output rewired to an input', () => {
  for (const name of ['permuted', 'balanced']) {
    const { left, right } = example(name);
    const { certificate } = buildCertificate(left, right);
    if (name === 'permuted') right.nodes[0].op = 'or';
    else right.ports.find((p) => p.name === 'alias').source = 'a.b';
    assert.equal(replayCertificate(left, right, certificate).status, 'UNKNOWN');
    assert.equal(buildCertificate(left, right).reason, 'CERTIFICATE_CONTRADICTION');
  }
});

test('partial propagation handles all eight operations and rejects invalid graphs', () => {
  const left = {
    ir_version: 'logic-ir/1.0',
    module: 'small',
    ports: [
      { name: 'a', direction: 'input', width: 1 },
      { name: 'Y', direction: 'output', source: 'p', width: 1 },
    ],
    nodes: [
      { id: 'z', op: 'zero', args: [] },
      { id: 'o', op: 'one', args: [] },
      { id: 'nz', op: 'not', args: ['z'] },
      { id: 'b', op: 'nand', args: ['a', 'o'] },
      { id: 'c', op: 'or', args: ['z', 'b'] },
      { id: 'd', op: 'nor', args: ['c', 'z'] },
      { id: 'e', op: 'and', args: ['d', 'nz'] },
      { id: 'p', op: 'xor', args: ['e', 'z'] },
    ],
  };
  const right = structuredClone(left);
  right.nodes = [];
  right.ports[1].source = 'a';
  assert.equal(buildCertificate(left, right).leaves, 2);
  right.ports[1].name = 'other';
  assert.equal(buildCertificate(left, right).status, 'UNKNOWN');
  left.nodes[0].args = ['unknown'];
  assert.equal(buildCertificate(left, left).status, 'UNKNOWN');
});

test('the certificate flag neither enables external SAT nor promotes a failed comparison', (t) => {
  const { left, right } = example('permuted');
  assert.equal(check(t, left, right, '--certificate').reason, 'BUDGET_EXCEEDED');
  const small = { ...left, nodes: [], ports: [left.ports[0], left.ports[1], left.ports.at(-1)] };
  assert.deepEqual(check(t, small, small), { status: 'PASS', checked: 4 });
  assert.equal(check(t, small, small, '--certificate').certificate.leaves, 2);
  const changed = structuredClone(small);
  changed.ports.at(-1).source = 'a_b';
  assert.equal(check(t, small, changed, '--certificate').status, 'FAIL');
});

test('requested evidence fails closed when the cover budget is exhausted', (t) => {
  const { left } = example('permuted');
  left.nodes.length = 11;
  left.ports = left.ports.slice(0, 12);
  left.ports.push({ name: 'parity', direction: 'output', width: 1, source: left.nodes.at(-1).id });
  for (const node of left.nodes) node.op = 'xor';
  assert.equal(check(t, left, left).status, 'PASS');
  const result = check(t, left, left, '--certificate');
  assert.equal(result.status, 'UNKNOWN');
  assert.equal(result.reason, 'CERTIFICATE_BUDGET_EXCEEDED');
});

test(
  'real Yosys archives agree with the pinned certificate hashes and reproduce the changed gate',
  {
    skip: process.env.SCHEMATIC_YOSYS_TEST !== '1',
    timeout: 270000,
  },
  (t) => {
    for (const name of ['permuted', 'balanced', 'changed']) {
      const { left, right } = example(name);
      const result = check(t, left, right, '--sat', '--certificate');
      if (name === 'changed') {
        assert.equal(result.status, 'FAIL');
        assert.deepEqual(result.counterexample.differentOutputs, ['Y']);
        assert.deepEqual(
          result.counterexample,
          replayWitness(left, right, result.counterexample.inputs),
        );
      } else {
        const expected = read(
          new URL('../../docs/evidence/hdl/certificate/' + name + '.json', import.meta.url),
        );
        assert.deepEqual(result, expected);
      }
    }
  },
);
