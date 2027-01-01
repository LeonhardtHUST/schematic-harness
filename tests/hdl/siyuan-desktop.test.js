import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { prepareDesign, replayDesign } from '../../packages/hdl/design.js';
import { prepare } from '../../packages/editor/model.js';
import { scene } from '../../packages/editor/draw.js';
import { renderSchematic } from '../../packages/render/index.js';
import { checkDesignBinding } from '../../packages/workbench/design.js';
import { desktopDesign } from '../../scripts/desktop-design.mjs';

const read = (name) =>
  readFileSync(new URL('../../docs/evidence/hdl/' + name, import.meta.url), 'utf8');
const sha = (v) => createHash('sha256').update(v).digest('hex');

function assertPackageView({ clearancePx, labelHeightPx, zoomOuts }) {
  assert.ok(clearancePx > 0);
  assert.ok(labelHeightPx >= 12);
  assert.ok(Number.isInteger(zoomOuts) && zoomOuts >= 0 && zoomOuts <= 2);
}

function assertLocator({ controlsVisible, restored, last, first }, parts) {
  assert.equal(controlsVisible, true);
  assert.equal(restored, true);
  assert.equal(last.id, 'U' + parts);
  assert.equal(first.id, 'U1');
  for (const view of [last, first]) {
    assertPackageView(view);
    assert.equal(view.zoomOuts, 0);
  }
}

function assertSavedArtwork(report, diagram, option) {
  const { width } = desktopDesign(option);
  assert.equal(report.parameter, 'W=' + width);
  assert.ok(report.labelHeightPx[0] < 22 && report.labelHeightPx[1] >= 22);
  const project = prepare({ ir: diagram });
  assert.equal(report.assets.length, 2);
  assert.equal(report.assets[0].previous, null);
  assert.equal(report.assets[0].rotation, 0);
  for (const asset of report.assets) {
    project.layout.parts[0].rotation = asset.rotation;
    assert.equal(sha(JSON.stringify({ ...project, previous: asset.previous })), asset.project);
    const { routes } = scene(project);
    assert.deepEqual(asset.routing, {
      wires: project.layout.wires.length,
      overlaps: 0,
      contacts: 0,
      routes: sha(JSON.stringify(routes)),
    });
    const { svg } = renderSchematic(project.ir, {
      backend: 'svg',
      layout: project.layout,
    });
    assert.deepEqual(asset.render, {
      svg: sha(svg),
      texts: svg.match(/<text\b/g).length,
      ...(asset.previous && { wrongDesignatorRejected: true }),
    });
  }
}

test('SiYuan rejects an unknown desktop mode and extra arguments before staging a release', () => {
  const script = fileURLToPath(new URL('../../scripts/siyuan-hdl.mjs', import.meta.url));
  for (const args of [
    ['--windows'],
    ['--desktop', 'edge34'],
    ['--native', 'edge34', 'unexpected'],
  ]) {
    const { status, stderr } = spawnSync(process.execPath, [script, 'release', 'out', ...args], {
      env: {},
      encoding: 'utf8',
      windowsHide: true,
      timeout: 10000,
    });
    assert.equal(status, 1);
    assert.match(stderr, /Use --native .* private Windows desktop/);
  }
});

test('SiYuan Store preflight covers release files without claiming a desktop run', () => {
  const preflight = JSON.parse(read('siyuan-native/preflight.json'));
  assert.equal(preflight.scope, 'store-files-and-plugin-manifest');
  assert.equal(preflight.launched, false);
  assert.equal(preflight.appx, preflight.version + '.0');
  assert.equal(preflight.plugin, JSON.parse(read('siyuan-release/result.json')).plugin);
  assert.deepEqual(preflight.entryPoints, {
    desktop: 'app\\SiYuan.exe',
    'siyuan.exe': 'app\\resources\\kernel\\SiYuan-Kernel.exe',
    protocol: 'siyuan',
  });
  for (const file of ['manifest', 'desktop', 'kernel', 'package', 'main', 'preload', 'workspace'])
    assert.match(preflight.hashes[file], /^[0-9a-f]{64}$/);
});
for (const [folder, other, format, option] of [
  ['siyuan-desktop', 'dsh-desktop', 'hdl-design/2'],
  ['siyuan-release', 'dsh-plugin', 'hdl-design/3'],
  ['siyuan-native', 'dsh-native', 'hdl-design/3'],
  ['siyuan-native/capture16', 'dsh-native/capture16', 'hdl-design/3', 'capture16'],
  ['siyuan-native/tower8', 'dsh-native/tower8', 'hdl-design/3', 'W=8'],
  ['siyuan-native/tower16', 'dsh-native/tower16', 'hdl-design/3', 'W=16'],
  ['siyuan-native/panel3', 'dsh-native/panel3', 'hdl-design/3', 'panel3'],
  ['siyuan-native/capture24', 'dsh-native/capture24', 'hdl-design/3', 'capture24'],
  ['siyuan-native/capture32', 'dsh-native/capture32', 'hdl-design/3', 'capture32'],
  ['siyuan-native/capture34', 'dsh-native/capture34', 'hdl-design/3', 'capture34'],
  ['siyuan-native/edge34', 'dsh-native/edge34', 'hdl-design/3', 'edge34'],
]) {
  const current = format === 'hdl-design/3';
  const native = folder.startsWith('siyuan-native');
  const { top, width, kind, source, registers, parts, paths } = desktopDesign(option);
  const wide = width > 2;
  const nested = kind === 'composition';
  const cert = JSON.parse(read(folder + '/' + top + '.design.json'));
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
      assert.equal(report.desktop.version, native ? '3.9.1' : '3.9.0');
      if (native) {
        const preflight = JSON.parse(read('siyuan-native/preflight.json'));
        assert.equal(report.version, preflight.version);
        assert.equal(report.plugin, preflight.plugin);
        assert.equal(
          report.archive,
          'e439b4f3071fe77bc9c48c66090cf25432d3208c856099bde7b7b05f84e24119',
        );
        assert.equal(
          report.kernel,
          '4cffba6b27f8fdbe47100c029b405476555f772d91ca7d2302a7a0df2f924522',
        );
        assert.equal(report.desktop.electron, '45.8.1');
        assert.deepEqual(report.cleanup, {
          jobsExited: true,
          kernelExited: true,
          temporaryCopiesRemoved: true,
        });
        for (const asset of report.assets) {
          assert.match(asset.storedSvg, /^[0-9a-f]{64}$/);
          assert.notEqual(asset.storedSvg, asset.svg);
        }
        assert.notEqual(report.assets[0].storedSvg, report.assets[1].storedSvg);
        assert.equal(report.downloadedIR, binding.hashes['sequential.json']);
        assert.equal(
          report.workspaceBuild,
          '86a5cd68f657016bc783d3396053c4e4e02dd171332d95feb416952d2bd48d15',
        );
        assert.equal(report.desktop.renderer, 'win32');
        assert.equal(report.desktop.protocolIntercepted, 'siyuan');
        assert.equal(report.desktop.privateDesktop, true);
        assert.equal(report.desktop.externalDevelopmentKernel, true);
        assert.match(report.desktop.windows, /^10\.0\.\d+$/);
        assert.deepEqual(spec.params, ['W=' + width]);
        assert.equal(preview.registers, registers);
        assert.equal(preview.diagram.components.length, parts);
        assert.equal(preview.instances?.length, paths);
        if (wide) {
          assertSavedArtwork(report, preview.diagram, option);
          assert.ok(Number.isInteger(report.proofElapsedMs) && report.proofElapsedMs > 0);
          const { module, ...audit } = report.draftAudit;
          assert.match(module, /^[A-Za-z][A-Za-z0-9]*\.lean$/);
          assert.deepEqual(audit, {
            markerObserved: true,
            slotBusyAtCancellation: true,
            processesExited: true,
            temporaryDirectoriesRemoved: true,
            slotsAvailable: 2,
          });
        }
      }
      assert.equal(sha(source), report.source);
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
          [nested ? 20 : 16, 13, 14, 16],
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
        assert.deepEqual(proof.modules, wide ? cert.proofs[0].modules : suite.hashes);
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

  test(folder + ' replay refuses missing, mismatched or downgraded evidence', async () => {
    for (const mutate of [
      ...(current
        ? [
            (c) => (c.proofs.at(-1).record.hashes['diagram.json'] = '0'.repeat(64)),
            (c) =>
              (c.proofs.at(-1).record.hashes[nested ? 'instances.json' : 'parameters.json'] =
                '0'.repeat(64)),
            (c) => c.proofs.at(-1).goals.pop(),
            (c) => c.proofs.at(-1).axioms.push('sorryAx'),
          ]
        : []),
      (c) => c.proofs.pop(),
      nested
        ? (c) => (c.proofs[0].record.paths[1] += '.fake')
        : (c) => c.proofs[0].record.registers++,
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
    if (!nested) return;
    const instances = structuredClone(preview.instances);
    instances.find((i) => Number.isInteger(i.parameters.N)).parameters.N++;
    await assert.rejects(check(cert, instances), /证明/);
    await assert.rejects(check(cert, []), /证明/);
  });

  test(
    folder + ' both desktop hosts verified identical files while binding different saved revisions',
    () => {
      const dsh = JSON.parse(read(other + '/' + top + '.design.json'));
      assert.deepEqual(cert.spec, dsh.spec);
      assert.deepEqual(cert.diagram, dsh.diagram);
      assert.deepEqual(binding.hashes, dsh.binding.hashes);
      assert.deepEqual(cert.proofs, dsh.proofs);
      assert.notEqual(binding.options, dsh.binding.options);
      assert.ok(binding.document.asset);
      assert.equal(dsh.binding.document.revision, 1);
      if (wide) {
        const stock = JSON.parse(read(other + '/preview.json'));
        // Two older renderer outputs have known label offsets. Compare the
        // current layout to the separate run on the temporary plugin copy.
        const matching = ['capture24', 'capture32'].includes(option)
          ? JSON.parse(read(other + '/layout/preview.json'))
          : stock;
        assert.deepEqual(report.assets[0].render, { svg: matching.svg, texts: matching.texts });
        assertPackageView(report.rotatedView);
        assertPackageView(stock.selectedView);
        if (matching !== stock) assertPackageView(matching.selectedView);
      }
    },
  );
}

for (const folder of ['siyuan-release', 'siyuan-native'])
  test(folder + ' embedded SVG survives restart with Lean disabled', () => {
    const preview = JSON.parse(read(folder + '/preview.json'));
    const report = JSON.parse(read(folder + '/result.json'));
    assert.equal(preview.leanEnabled, false);
    assert.equal(preview.restarted, true);
    assert.notEqual(preview.document, report.document);
    assert.equal(preview.source, report.source);
    assert.deepEqual(preview.desktop, report.desktop);
    if (folder === 'siyuan-native') {
      assert.deepEqual(preview.cleanup, report.cleanup);
      assert.equal(preview.downloadedIR, report.downloadedIR);
    }
    const signatures = ({ assets }) =>
      assets.map(({ ir, svg, storedSvg, rotation }) => ({ ir, svg, storedSvg, rotation }));
    assert.deepEqual(signatures(preview), signatures(report));
  });

test('SiYuan tower16 matches the first SVG from the verified run and preserves IR through rotation', () => {
  const preview = JSON.parse(read('siyuan-native/tower16/preview.json'));
  const reference = JSON.parse(read('siyuan-native/tower16/result.json'));
  const { spec } = JSON.parse(read('siyuan-native/tower16/tower.design.json'));
  const { files, preview: expected } = prepareDesign(spec);
  assert.equal(preview.parameter, 'W=16');
  assert.equal(preview.leanEnabled, false);
  assert.equal(preview.restarted, true);
  assert.equal(preview.source, sha(files['source.sv']));
  assert.equal(preview.downloadedIR, sha(files['sequential.json']));
  assert.equal(expected.diagram.components.length, 48);
  assert.equal(expected.registers, 64);
  assert.notEqual(preview.document, reference.document);
  assert.equal(preview.downloadedIR, reference.downloadedIR);
  assert.equal(preview.assets[0].storedSvg, reference.assets[0].storedSvg);
  assert.deepEqual(preview.desktop, reference.desktop);
  assert.deepEqual(preview.cleanup, reference.cleanup);
  const [first, second] = preview.assets;
  assert.equal(first.ir, sha(files['diagram.json']));
  assert.equal(first.ir, second.ir);
  assert.notEqual(first.storedSvg, second.storedSvg);
  assert.equal(second.previous, first.file);
  assert.equal(second.rotation, (first.rotation + 90) % 360);
});

test('SiYuan can bring the entire rotated U1 and its captions into view in capture32', () => {
  const preview = JSON.parse(read('siyuan-native/capture32/preview.json'));
  const report = JSON.parse(read('siyuan-native/capture32/result.json'));
  const { diagram } = JSON.parse(read('siyuan-native/capture32/capture.design.json'));
  assert.equal(preview.leanEnabled, false);
  assert.equal(preview.restarted, true);
  assert.notEqual(preview.document, report.document);
  assert.equal(preview.downloadedIR, report.downloadedIR);
  assert.equal(preview.source, report.source);
  assert.deepEqual(preview.desktop, report.desktop);
  assert.deepEqual(preview.cleanup, report.cleanup);
  assertSavedArtwork(preview, diagram, 'capture32');
  assert.deepEqual(
    preview.assets.map((a) => a.render),
    report.assets.map((a) => a.render),
  );
  assertPackageView(preview.rotatedView);
});

test('edge34 finds U100 and U1 and restores the full drawing in SiYuan and the temporary DSH editor', () => {
  const preview = JSON.parse(read('siyuan-native/edge34/locate/preview.json'));
  const stock = JSON.parse(read('siyuan-native/edge34/preview.json'));
  const dsh = JSON.parse(read('dsh-native/edge34/locate/preview.json'));
  assert.equal(preview.leanEnabled, false);
  assert.equal(preview.restarted, true);
  assert.notEqual(preview.document, stock.document);
  for (const key of ['source', 'desktop', 'cleanup', 'downloadedIR', 'archive', 'plugin', 'kernel'])
    assert.deepEqual(preview[key], stock[key]);
  for (const [i, asset] of preview.assets.entries()) {
    assert.equal(asset.ir, dsh.ir);
    for (const key of ['render', 'routing', 'rotation'])
      assert.deepEqual(asset[key], stock.assets[i][key]);
  }
  assert.equal(preview.assets.length, 2);
  assert.equal(preview.assets[1].previous, preview.assets[0].file);
  assert.equal(preview.assets[0].render.svg, dsh.svg);
  assert.equal(dsh.parts, 100);
  assertLocator(preview.locator, dsh.parts);
  assertLocator(dsh.locator, dsh.parts);
});

const locatorPreviews = ['capture16', 'tower8', 'toggle128', 'duo64'];
for (const folder of [...locatorPreviews, 'capture34', 'edge34', 'panel12', 'tower33', 'rack16']) {
  test(folder + ' both Windows hosts reopen the same diagram with Lean disabled', () => {
    const preview = JSON.parse(read('siyuan-native/' + folder + '/preview.json'));
    const option = folder.startsWith('tower') ? 'W=' + folder.slice(5) : folder;
    const { kind, top, source, width, parts } = desktopDesign(option);
    const spec = { kind, top, source, params: ['W=' + width], mode: 'packages' };
    const {
      preview: { diagram },
      files,
    } = prepareDesign(spec);
    const { desktop, cleanup } = JSON.parse(read('siyuan-native/result.json'));
    assert.equal(preview.leanEnabled, false);
    assert.equal(preview.restarted, true);
    assert.equal(preview.source, sha(spec.source));
    assert.deepEqual(preview.desktop, desktop);
    assert.deepEqual(preview.cleanup, cleanup);
    assert.equal(preview.downloadedIR, sha(files['sequential.json']));
    assertSavedArtwork(preview, diagram, option);
    const [first, second] = preview.assets;
    assert.equal(first.ir, sha(files['diagram.json']));
    assert.equal(first.ir, second.ir);
    assert.notEqual(first.storedSvg, second.storedSvg);
    assert.equal(second.previous, first.file);
    assert.equal(second.rotation, 90);
    const dsh = JSON.parse(read('dsh-native/' + folder + '/no-lean/preview.json'));
    const smoke = JSON.parse(read('dsh-native/' + folder + '/no-lean/smoke.json'));
    assert.deepEqual(smoke, {
      ...JSON.parse(read('dsh-native/tower16/smoke.json')),
      parameter: spec.params[0],
    });
    assert.equal(dsh.parts, parts);
    assert.equal(dsh.parts, diagram.components.length);
    assert.ok(dsh.size.every((n) => n > 0));
    assert.ok(dsh.labelHeightPx[0] < 22 && dsh.labelHeightPx[1] >= 22);
    assert.equal(first.ir, dsh.ir);
    assert.deepEqual(first.render, { svg: dsh.svg, texts: dsh.texts });
    if (locatorPreviews.includes(folder)) assertLocator(preview.locator, parts);
    if (folder !== 'capture34') {
      assertPackageView(preview.rotatedView);
      assertPackageView(dsh.selectedView);
    }
  });
}
