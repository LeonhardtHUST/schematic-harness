import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createService } from '../../apps/server/index.js';
import { createClient } from '../../packages/client/index.js';
import { apply } from '../../plugins/dsh-design/index.js';
import { prepareDesign } from '../../packages/hdl/design.js';
import { checkDesignBinding } from '../../packages/workbench/design.js';

const read = (file) =>
  readFileSync(new URL('../../docs/evidence/hdl/' + file, import.meta.url), 'utf8');
const json = (file) => JSON.parse(read(file + '.json'));
const fixtureSpec = {
  kind: 'composition',
  top: 'tower',
  source: read('nested/tower.sv'),
  params: ['W=2'],
  mode: 'packages',
};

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
