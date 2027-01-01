import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createService } from '../../apps/server/index.js';
import { createClient } from '../../packages/client/index.js';
import { apply } from '../../plugins/dsh-design/index.js';
import { prepareDesign } from '../../packages/hdl/design.js';
import { renderSchematic } from '../../packages/render/index.js';
import { checkDesignBinding } from '../../packages/workbench/design.js';
import { desktopDesign } from '../../scripts/desktop-design.mjs';

const read = (file) =>
  readFileSync(new URL('../../docs/evidence/hdl/' + file, import.meta.url), 'utf8');
const json = (file) => JSON.parse(read(file + '.json'));
const digest = (value) => createHash('sha256').update(value).digest('hex');
const fixtureSpec = {
  kind: 'composition',
  top: 'tower',
  source: read('nested/tower.sv'),
  params: ['W=2'],
  mode: 'packages',
};

test('DSH rejects an implicit visible Electron launch before opening the host', () => {
  const script = fileURLToPath(new URL('../../scripts/dsh-desktop.mjs', import.meta.url));
  const refuse = (args, message) => {
    const { status, stderr } = spawnSync(process.execPath, [script, ...args], {
      env: {},
      input: '{}\n',
      encoding: 'utf8',
      windowsHide: true,
      timeout: 10000,
    });
    assert.equal(status, 1);
    assert.match(stderr, message);
  };
  for (const args of [['out'], ['out', 'plugin.tgz'], ['out', 'plugin.tgz', '--development']])
    refuse(args, /DSH requires --native/);
  if (process.platform === 'win32') refuse(['--native'], /Private desktop helper/);
  else {
    refuse(['out', 'plugin.tgz', '--native'], /Missing SCHEMATIC_NATIVE_MODULES/);
    for (const mode of ['--compare-layout', '--compare-editor'])
      refuse(
        ['out', 'plugin.tgz', '--native', 'edge34', mode],
        /private desktop with Lean disabled/,
      );
  }
});

test('the read-only DSH release check records the update channel without contacting it', () => {
  const { version, exe, asar } = json('dsh-native/desktop');
  const preflight = json('dsh-native/preflight');
  assert.match(preflight.hashes.update, /^[0-9a-f]{64}$/);
  assert.deepEqual(preflight, {
    scope: 'installation-files',
    launched: false,
    version,
    executable: 'DeepSeek Harness.exe',
    hashes: { exe, asar, update: preflight.hashes.update },
    updater: { provider: 'generic', channel: 'nightly', contacted: false },
  });
});

for (const folder of ['dsh-desktop', 'dsh-plugin', 'dsh-release', 'dsh-native']) {
  const installed = folder !== 'dsh-desktop';
  const native = folder === 'dsh-native';
  const packaged = folder === 'dsh-release' || native;
  test(
    folder + ' binds the nested source, instance paths, physical pins and decoders',
    async () => {
      const cert = json(folder + '/tower.design');
      const { spec } = cert;
      const desktop = json(folder + '/desktop');
      if (installed) {
        assert.equal(desktop.plugin, 'dsh-electronic-schematic');
        assert.equal(desktop.installed, true);
        assert.equal(desktop.restarted, true);
        assert.ok(desktop.sessions >= 2);
        for (const key of ['client', 'archive']) assert.match(desktop[key], /^[0-9a-f]{64}$/);
        assert.deepEqual(json(folder + '/cancellation'), { cancelled: 1 });
        assert.deepEqual(desktop.targets, [20, 13, 14, 16]);
        assert.deepEqual(cert.binding.hashes, json('dsh-desktop/tower.design').binding.hashes);
        assert.deepEqual(cert.proofs.at(-1).record, json('artifact-json/report').receipts[0]);
      }
      if (packaged) {
        assert.deepEqual(json(folder + '/replay'), {
          status: 'PROVED',
          format: cert.format,
          scope: 'source-ir-pins',
          top: spec.top,
          params: spec.params,
          binding: cert.binding,
          audits: cert.proofs.map(({ suite, goals, axioms }) => ({ suite, goals, axioms })),
        });
        const previous = json('dsh-plugin/desktop');
        for (const key of ['version', 'electron', 'pluginVersion', 'archive', 'client']) {
          assert.equal(desktop[key], previous[key]);
        }
        if (native) {
          const wine = json('dsh-release/desktop');
          assert.equal(desktop.wine, undefined);
          assert.match(desktop.windows, /^10\.0\.\d+$/);
          assert.equal(desktop.privateDesktop, true);
          assert.equal(desktop.protocolIntercepted, 'dsh');
          assert.equal(desktop.installation, 'offline-profile');
          assert.equal(desktop.exe, wine.exe);
          assert.equal(desktop.asar, wine.asar);
          assert.deepEqual(json('dsh-native/smoke'), {
            sessions: desktop.sessions,
            rejectedWrongProject: true,
            privateDesktop: true,
            restarted: true,
            jobsExited: true,
            temporaryCopyRemoved: true,
            leanEnabled: false,
          });
          assert.notEqual(
            cert.binding.document.id,
            json('dsh-release/tower.design').binding.document.id,
          );
        } else assert.match(desktop.wine, /^wine-11\.0/);
        assert.match(desktop.exe, /^[0-9a-f]{64}$/);
        assert.match(desktop.asar, /^[0-9a-f]{64}$/);
        const siyuan = json('siyuan-release/tower.design');
        assert.deepEqual(cert.proofs, siyuan.proofs);
        assert.deepEqual(cert.binding.hashes, siyuan.binding.hashes);
        assert.notEqual(cert.binding.options, siyuan.binding.options);
        assert.notEqual(
          cert.binding.document.id,
          json('dsh-plugin/tower.design').binding.document.id,
        );
      }
      assert.equal(desktop.development, !packaged);
      assert.equal(desktop.isolated, true);
      assert.equal(desktop.clearedOnChange, true);
      assert.equal(desktop.rejectedStaleRevision, true);
      assert.equal(desktop.rejectedWrongProject, true);
      const { preview, files } = prepareDesign(spec);
      const doc = cert.binding.document;
      assert.equal(doc.revision, 1);
      assert.equal(cert.format, installed ? 'hdl-design/3' : 'hdl-design/2');
      assert.deepEqual(spec, fixtureSpec);
      await checkDesignBinding(cert, spec, preview.diagram, doc, preview.target, preview.instances);
      const sha = (text) => createHash('sha256').update(text).digest('hex');
      assert.deepEqual(
        cert.binding.hashes,
        Object.fromEntries(Object.entries(files).map(([name, text]) => [name, sha(text)])),
      );
      assert.deepEqual(
        cert.proofs[0].record.paths,
        JSON.parse(files['instances.json']).map((instance) => instance.path),
      );
      assert.deepEqual(
        cert.proofs.map((p) => p.suite),
        ['nested', 'sequential-diagram', 'temporal-json', ...(installed ? ['artifact-json'] : [])],
      );
      assert.deepEqual(
        cert.proofs.map((p) => p.goals.length),
        desktop.targets,
      );
      for (const p of cert.proofs) {
        const report = json(p.suite + '/report');
        // Only the standalone reference run includes the negative controls.
        if (p.suite === 'artifact-json') delete report.hashes['Rejected.lean'];
        assert.deepEqual(p.modules, report.hashes);
        const goals =
          p.suite === 'nested'
            ? report.goals.slice(0, report.goals.indexOf('NestedAudit.binding') + 1)
            : report.goals;
        assert.deepEqual(p.goals, goals);
        assert.deepEqual(p.axioms, []);
      }
    },
  );

  test(folder + ' rejects a changed source, specialization, revision, or decoder', async () => {
    const cert = json(folder + '/tower.design');
    const { spec } = cert;
    const doc = cert.binding.document;
    const { preview } = prepareDesign(spec);
    if (installed) {
      for (const file of ['diagram.json', 'instances.json']) {
        const copy = structuredClone(cert);
        copy.proofs.at(-1).record.hashes[file] = '0'.repeat(64);
        await assert.rejects(
          checkDesignBinding(copy, spec, preview.diagram, doc, preview.target, preview.instances),
          /不匹配/,
        );
      }
    }
    const crossed = structuredClone(preview.instances);
    crossed[4].connections.d = 'mid';
    await assert.rejects(
      checkDesignBinding(cert, spec, preview.diagram, doc, preview.target, crossed),
      /不匹配/,
    );
    for (const [copy, opts, row] of [
      [cert, { ...spec, source: spec.source + '\n' }, doc],
      [cert, { ...spec, params: ['W=3'] }, doc],
      [cert, spec, { ...doc, revision: 2 }],
      [{ ...cert, proofs: cert.proofs.slice(0, -1) }, spec, doc],
    ])
      await assert.rejects(
        checkDesignBinding(copy, opts, preview.diagram, row, preview.target, preview.instances),
        /不匹配/,
      );
  });
}

test('the DSH command only verifies the paired session and saved revision', async (t) => {
  const spec = fixtureSpec;
  const { server, pairing } = createService({ lean: false });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const port = String(server.address().port);
  const web = createClient('http://127.0.0.1:' + port);
  await web.pair(pairing);
  const { diagram } = await web.mapDesign(spec);
  const project = { ir: diagram };
  const { id, revision } = await web.save({ title: 'tower', project });
  const { code } = await web.call('invite', { id });
  const other = await web.save({
    title: 'tower-1',
    project: { ir: (await web.mapDesign({ ...spec, params: ['W=1'] })).diagram },
  });
  const sibling = await web.call('invite', { id: other.id });
  const config = {
    SCHEMATIC_FIXTURE_PORT: port,
    SCHEMATIC_FIXTURE_INVITE: JSON.stringify([code, sibling.code]),
  };
  for (const [key, value] of Object.entries(config)) {
    const old = process.env[key];
    t.after(() => {
      if (old === undefined) delete process.env[key];
      else process.env[key] = old;
    });
    process.env[key] = value;
  }
  let registration;
  apply({
    effect: (fn) => fn(),
    commands: {
      register: (entry) => {
        registration = entry;
      },
    },
  });
  assert.equal(registration.recordInput, false);
  const call = async (agentId, input) =>
    JSON.parse(
      (await registration.handler({ agent: { id: agentId }, rawInput: JSON.stringify(input) }))
        .text,
    );
  const verify = { action: 'verify', index: 0, source: spec.source, param: 'W=2' };
  const failed = { error: 'CHECK_FAILED' };
  assert.deepEqual(await call('a', verify), failed);
  assert.deepEqual(await call('a', { action: 'connect' }), {
    projects: [
      { title: 'tower', revision: 1 },
      { title: 'tower-1', revision: 1 },
    ],
  });
  assert.deepEqual(await call('b', verify), failed);
  assert.deepEqual(await call('a', { ...verify, index: 2 }), failed);
  async function run(input) {
    const { ticket } = await call('a', input);
    assert.ok(Number.isInteger(ticket));
    const poll = { action: 'status', ticket };
    assert.deepEqual(await call('b', poll), failed);
    assert.deepEqual(await call('a', { ...poll, ticket: ticket - 1 }), failed);
    assert.deepEqual(await call('a', input), failed);
    for (let i = 0; i < 100; i++) {
      const data = await call('a', poll);
      if (!data.ticket) {
        assert.deepEqual(await call('a', poll), failed);
        return data;
      }
      await delay(25);
    }
    assert.fail('Timed out waiting for the local command');
  }
  assert.deepEqual(await run({ ...verify, param: 'W=3' }), failed);
  assert.deepEqual(await run({ ...verify, index: 1 }), failed);
  assert.deepEqual(await run({ ...verify, index: 1, param: 'W=1' }), { status: 'UNAVAILABLE' });
  assert.deepEqual(await run(verify), { status: 'UNAVAILABLE' });
  await web.save({ id, revision, title: 'tower', project });
  assert.deepEqual(await run(verify), { error: 'REVISION_CONFLICT' });
});

test('DSH Windows installs the offline plugin and rejects a different 16-bit project after restart', () => {
  assert.deepEqual(json('dsh-native/tower16/smoke'), {
    ...json('dsh-native/smoke'),
    installation: 'offline-cli',
    parameter: 'W=16',
  });
});

test('DSH edge34 editor comparison preserves the stock plugin IR and SVG', () => {
  const release = json('dsh-native/desktop');
  const file = (name) => json('dsh-native/edge34/' + name);
  const build = file('locate/client');
  assert.equal(build.base, release.archive);
  assert.equal(build.baseline, release.client);
  assert.match(build.candidate, /^[0-9a-f]{64}$/);
  assert.notEqual(build.baseline, build.candidate);
  assert.equal(
    build.editor,
    digest(readFileSync(new URL('../../packages/editor/index.js', import.meta.url))),
  );
  const { locator, ...preview } = file('locate/preview');
  assert.ok(locator);
  assert.deepEqual(preview, file('no-lean/preview'));
  assert.deepEqual(file('locate/smoke'), {
    ...file('no-lean/smoke'),
    editor: 'workspace-copy',
  });
});

const nativeDownloads = [
  ['capture16'],
  ['tower8', 'W=8'],
  ['tower16', 'W=16'],
  ['panel3'],
  ['capture24'],
  ['capture32'],
  ['capture34'],
  ['edge34'],
];
for (const [folder, option = folder] of nativeDownloads)
  test('DSH Windows cancels live Lean jobs on cancel and edit, then proves ' + folder, async () => {
    const { top, width, registers, parts, source, kind, paths } = desktopDesign(option);
    const readback = (name) => json('dsh-native/' + folder + '/' + name);
    const status = readback('cancellation');
    assert.equal(status.cancelled, 2);
    assert.equal(status.jobsExited, true);
    assert.equal(status.temporaryCopyRemoved, true);
    assert.deepEqual(
      status.requests.map((r) => r.status),
      [200, 'aborted', 'aborted', 200, 409],
    );
    assert.ok(status.requests.every((r) => Number.isInteger(r.elapsedMs) && r.elapsedMs >= 0));
    assert.deepEqual(
      status.audits.map((a) => a.trigger),
      ['cancel', 'edit'],
    );
    for (const audit of status.audits) {
      assert.match(audit.module, /^[A-Za-z][A-Za-z0-9]*\.lean$/);
      assert.equal(audit.markerObserved, true);
      assert.equal(audit.slotBusyAtCancellation, true);
      assert.equal(audit.processesExited, true);
      assert.equal(audit.temporaryDirectoriesRemoved, true);
      assert.equal(audit.slotsAvailable, 2);
    }
    const cert = readback(top + '.design');
    const { spec, binding, proofs } = cert;
    assert.deepEqual(readback('desktop'), {
      ...json('dsh-native/desktop'),
      node: 'v26.13.1',
      installation: 'offline-cli',
      targets: [paths ? 20 : 16, 13, 14, 16],
      parameter: 'W=' + width,
      documentBinding: binding.options,
    });
    assert.deepEqual(spec, { top, kind, source, params: ['W=' + width], mode: 'packages' });
    const workbench = json('design/' + folder + '-indexed.design');
    assert.deepEqual(spec, workbench.spec);
    assert.deepEqual(cert.diagram, workbench.diagram);
    assert.deepEqual(binding.hashes, workbench.binding.hashes);
    assert.deepEqual(proofs, workbench.proofs);
    const { preview, files } = prepareDesign(spec);
    const check = (record) =>
      checkDesignBinding(
        record,
        spec,
        preview.diagram,
        binding.document,
        preview.target,
        preview.instances,
      );
    assert.equal(binding.document.revision, 1);
    assert.equal(preview.registers, registers);
    assert.equal(preview.diagram.components.length, parts);
    assert.equal(preview.instances?.length, paths);
    await check(cert);
    for (const [name, text] of Object.entries(files))
      assert.equal(binding.hashes[name], createHash('sha256').update(text).digest('hex'));
    for (const proof of proofs) {
      assert.deepEqual(proof.axioms, []);
      assert.deepEqual(proof.modules, proofs[0].modules);
    }
    assert.deepEqual(readback('replay'), {
      status: 'PROVED',
      format: 'hdl-design/3',
      scope: 'source-ir-pins',
      top,
      params: spec.params,
      binding,
      audits: proofs.map(({ suite, goals, axioms }) => ({ suite, goals, axioms })),
    });
    const changed = structuredClone(cert);
    delete changed.proofs.at(-1).modules['ArtifactIndexed.lean'];
    await assert.rejects(check(changed), /不匹配/);
  });

const shippedLabelPositions = {
  capture24: [[23294, 326, 23340, 344]],
  capture32: [
    [62115, 326, 62060, 344],
    [62115, 274, 62060, 292],
  ],
};
for (const [folder] of nativeDownloads) {
  test(folder + ' DSH displays the paired IR and downloads the same SVG', () => {
    const file = (name) => json('dsh-native/' + folder + '/' + name);
    const { diagram, binding } = json('design/' + folder + '-indexed.design');
    const { svg } = renderSchematic(diagram, { backend: 'svg' });
    const preview = file('preview');
    assert.equal(preview.ir, binding.hashes['diagram.json']);
    assert.equal(preview.parts, diagram.components.length);
    assert.equal(preview.texts, svg.match(/<text\b/g).length);
    assert.ok(preview.size.every((n) => n > 0));
    assert.ok(preview.labelHeightPx[0] < 22 && preview.labelHeightPx[1] >= 22);
    const older = shippedLabelPositions[folder];
    if (!older) {
      assert.equal(preview.svg, digest(svg));
      return;
    }
    // The shipped renderer collides with a junction on these three labels.
    // Reproduce only those coordinate and font-size deltas, then compare every byte.
    let stock = svg;
    for (const [x, y, oldX, oldY] of older) {
      const before = `x="${x}" y="${y}" font-size="10"`;
      const after = `x="${oldX}" y="${oldY}" font-size="14"`;
      assert.equal(stock.split(before).length, 2);
      stock = stock.replace(before, after);
    }
    assert.equal(preview.svg, digest(stock));
    assert.notEqual(preview.svg, digest(svg));
    const copy = file('layout/preview');
    assert.equal(copy.ir, preview.ir);
    assert.equal(copy.svg, digest(svg));
    assert.ok(copy.labelHeightPx[0] < 22 && copy.labelHeightPx[1] >= 22);
    const release = json('dsh-native/desktop');
    assert.deepEqual(file('layout/renderer'), {
      base: release.archive,
      client: release.client,
      files: Object.fromEntries(
        ['branches.js', 'draw.js', 'labels.js', 'model.js'].map((file) => [
          file,
          digest(readFileSync(new URL('../../packages/editor/' + file, import.meta.url))),
        ]),
      ),
    });
    assert.deepEqual(file('layout/smoke'), {
      ...json('dsh-native/tower16/smoke'),
      renderer: 'workspace-copy',
      parameter: 'W=' + Number(folder.slice(7)),
    });
  });
}
