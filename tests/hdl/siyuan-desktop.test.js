import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { prepareDesign, replayDesign } from '../../packages/hdl/design.js';
import { checkDesignBinding } from '../../packages/workbench/design.js';

const read = (name) =>
  readFileSync(new URL('../../docs/evidence/hdl/' + name, import.meta.url), 'utf8');
const sha = (v) => createHash('sha256').update(v).digest('hex');
test('SiYuan Store preflight covers release files without claiming a desktop run', () => {
  const preflight = JSON.parse(read('siyuan-native/preflight.json'));
  assert.equal(preflight.scope, 'store-files-and-plugin-manifest');
  assert.equal(preflight.launched, false);
  assert.equal(preflight.appx, preflight.version + '.0');
  assert.equal(preflight.plugin, JSON.parse(read('siyuan-release/result.json')).plugin);
  for (const file of ['desktop', 'kernel', 'package', 'main', 'preload', 'workspace'])
    assert.match(preflight.hashes[file], /^[0-9a-f]{64}$/);
});
for (const [folder, other, format] of [
  ['siyuan-desktop', 'dsh-desktop', 'hdl-design/2'],
  ['siyuan-release', 'dsh-plugin', 'hdl-design/3'],
]) {
  const current = format === 'hdl-design/3';
  const cert = JSON.parse(read(folder + '/tower.design.json'));
  const report = JSON.parse(read(folder + '/result.json'));
  const { spec, binding } = cert;
  const { preview, files } = prepareDesign(spec);
  const check = (candidate, instances = preview.instances) =>
    checkDesignBinding(
      candidate,
      spec,
      preview.diagram,
      binding.document,
      preview.target,
      instances,
    );

  test(
    folder + ' a SiYuan note keeps the same electrical IR but binds the proof to the second asset',
    async () => {
      assert.equal(report.desktop.packaged, true);
      assert.equal(report.desktop.version, '3.9.0');
      assert.equal(sha(read('nested/tower.sv')), report.source);
      assert.equal(report.source, sha(spec.source));
      assert.equal(cert.format, format);
      if (current) {
        const replay = JSON.parse(read(folder + '/replay.json'));
        assert.deepEqual(replay, {
          status: 'PROVED',
          format,
          scope: 'source-ir-pins',
          top: spec.top,
          params: spec.params,
          binding,
          audits: cert.proofs.map(({ suite, goals, axioms }) => ({ suite, goals, axioms })),
        });
        assert.equal(report.restarted, true);
        assert.equal(report.draftCancelled, true);
        assert.deepEqual(
          report.audits.map(([, n]) => n),
          [20, 13, 14, 16],
        );
      }
      const [first, second] = report.assets;
      assert.equal(first.ir, second.ir);
      assert.notEqual(first.svg, second.svg);
      assert.notEqual(first.project, second.project);
      assert.equal(second.rotation, (first.rotation + 90) % 360);
      assert.equal(second.previous, first.file);
      assert.equal(
        second.file,
        'assets/schematic-harness/' + binding.document.asset + '.schematic.json',
      );
      assert.equal(second.ir, binding.hashes['diagram.json']);
      assert.equal(report.invalidated, true);
      assert.deepEqual(report.history, {
        viewed: first.file,
        current: second.file,
        lateCertificateHidden: true,
      });
      assert.deepEqual(
        binding.hashes,
        Object.fromEntries(Object.entries(files).map(([k, v]) => [k, sha(v)])),
      );
      assert.deepEqual(
        report.audits,
        cert.proofs.map((p) => [p.suite, p.goals.length]),
      );
      for (const proof of cert.proofs) {
        const suite = JSON.parse(read(proof.suite + '/report.json'));
        if (proof.suite === 'artifact-json') delete suite.hashes['Rejected.lean'];
        assert.deepEqual(proof.modules, suite.hashes);
        assert.deepEqual(proof.axioms, []);
        const goals =
          proof.suite === 'nested'
            ? suite.goals.slice(0, suite.goals.indexOf('NestedAudit.binding') + 1)
            : suite.goals;
        assert.deepEqual(proof.goals, goals);
      }
      await check(cert);
      const asset = first.file.split('/').at(-1).split('.')[0];
      await assert.rejects(
        checkDesignBinding(
          cert,
          spec,
          preview.diagram,
          { asset },
          preview.target,
          preview.instances,
        ),
        /证明/,
      );
      const changed = structuredClone(cert);
      changed.binding.document.asset = asset;
      await assert.rejects(replayDesign(changed), /options changed/);
    },
  );

  test(folder + ' nested replay refuses missing, mismatched or downgraded evidence', async () => {
    for (const mutate of [
      ...(current
        ? [
            (c) => (c.proofs.at(-1).record.hashes['diagram.json'] = '0'.repeat(64)),
            (c) => (c.proofs.at(-1).record.hashes['instances.json'] = '0'.repeat(64)),
            (c) => c.proofs.at(-1).goals.pop(),
            (c) => c.proofs.at(-1).axioms.push('sorryAx'),
          ]
        : []),
      (c) => c.proofs.pop(),
      (c) => (c.proofs[0].record.paths[1] = 'tower.lo.fake'),
      (c) => {
        const p = c.proofs[0];
        p.record.paths = ['tower.fake'];
        p.suite = 'composition';
        p.goals = ['CompositionProof.correct', 'CompositionAudit.binding'];
      },
      (c) => c.proofs[0].goals.pop(),
      (c) => c.proofs[2].goals.pop(),
      (c) => (c.proofs[2].record.hashes['sequential.json'] = 'a'.repeat(64)),
      (c) => (c.proofs[2].record.hashes['parameters.json'] = 'a'.repeat(64)),
      (c) => c.proofs[2].record.parameters.W++,
      (c) => c.proofs[2].axioms.push('sorryAx'),
      (c) => {
        c.format = 'hdl-design/1';
        c.proofs.pop();
      },
    ]) {
      const bad = structuredClone(cert);
      mutate(bad);
      await assert.rejects(check(bad), /证明/);
    }
    const instances = structuredClone(preview.instances);
    instances[1].parameters.N++;
    await assert.rejects(check(cert, instances), /证明/);
    await assert.rejects(check(cert, []), /证明/);
  });

  test(
    folder +
      ' both desktop hosts verified identical tower files while binding different saved revisions',
    () => {
      const dsh = JSON.parse(read(other + '/tower.design.json'));
      assert.deepEqual(cert.spec, dsh.spec);
      assert.deepEqual(binding.hashes, dsh.binding.hashes);
      assert.deepEqual(cert.proofs, dsh.proofs);
      assert.notEqual(binding.options, dsh.binding.options);
      assert.ok(binding.document.asset);
      assert.equal(dsh.binding.document.revision, 1);
    },
  );
}

test('the embedded SVG preview survives restart with Lean disabled', () => {
  const preview = JSON.parse(read('siyuan-release/preview.json'));
  const report = JSON.parse(read('siyuan-release/result.json'));
  assert.equal(preview.leanEnabled, false);
  assert.equal(preview.restarted, true);
  assert.notEqual(preview.document, report.document);
  assert.equal(preview.source, report.source);
  assert.deepEqual(preview.desktop, report.desktop);
  const signatures = ({ assets }) => assets.map(({ ir, svg, rotation }) => ({ ir, svg, rotation }));
  assert.deepEqual(signatures(preview), signatures(report));
});
