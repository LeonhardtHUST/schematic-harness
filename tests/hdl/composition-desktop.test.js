import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { prepareDesign } from '../../packages/hdl/design.js';
import { importVerilog } from '../../packages/hdl/import.js';
import { emitVerilog } from '../../packages/hdl/index.js';
import { pinTable } from '../../packages/hdl/pin-table.js';
import { checkPackage } from '../../packages/logic-devices/index.js';
import { checkDesignBinding } from '../../packages/workbench/design.js';

const text = (file) =>
  readFileSync(new URL('../../docs/evidence/hdl/' + file, import.meta.url), 'utf8');
const receipt = (name) => JSON.parse(text(name + '/report.json'));
const file = (name) => JSON.parse(text('windows-design/' + name + '.json'));
const report = file('windows');
const sha = (value) => createHash('sha256').update(value).digest('hex');

test('the desktop scalar proof binds the downloaded pin table, export and reference', () => {
  const cert = file('scalar.proof');
  const source = text('frontend/user.v');
  const { ir, contract } = importVerilog(source, 'packages');
  const { logic } = checkPackage(ir, contract);
  const output = emitVerilog(logic, { style: 'assign' });
  assert.equal(cert.reference, source);
  assert.equal(cert.source, output.source);
  assert.deepEqual(cert.physical, pinTable(ir, contract, output.ports));
  assert.equal(cert.hashes['physical.json'], sha(JSON.stringify(cert.physical)));
  assert.equal(cert.hashes['physical.json'], report.scalar.pins);
  assert.deepEqual(cert.goals, receipt('physical').goals);
  assert.deepEqual(cert.axioms, []);
});

for (const kind of ['hierarchy', 'composition'])
  test(
    'the desktop ' + kind + ' proof binds the saved document and all candidate files',
    async () => {
      const cert = file(kind + '.design');
      const spec =
        kind === 'composition'
          ? {
              kind,
              top: 'pipeline',
              params: ['W=2'],
              mode: 'packages',
              source: text('composition/pipeline.sv'),
            }
          : {
              kind,
              top: 'choose',
              params: ['MODE=1'],
              mode: 'packages',
              source: text('elaboration/choose.v'),
            };
      const { preview, files } = prepareDesign(spec);
      const doc = cert.binding.document;
      assert.equal(doc.revision, 1);
      assert.deepEqual(cert.spec, spec);
      await checkDesignBinding(cert, cert.spec, preview.diagram, doc, preview.target);
      assert.deepEqual(cert.binding.hashes, report[kind].hashes);
      assert.deepEqual(
        cert.binding.hashes,
        Object.fromEntries(Object.entries(files).map(([k, v]) => [k, sha(v)])),
      );
      assert.deepEqual(
        cert.proofs.map((p) => p.goals.length),
        report[kind].targets,
      );
      for (const p of cert.proofs) {
        const suite = receipt(p.suite);
        assert.deepEqual(p.modules, suite.hashes);
        // CLI archive additionally checks the optional flat SV output.
        const goals =
          p.suite === 'composition'
            ? suite.goals.slice(0, suite.goals.indexOf('CompositionAudit.binding') + 1)
            : suite.goals;
        assert.deepEqual(p.goals, goals);
      }
    },
  );
