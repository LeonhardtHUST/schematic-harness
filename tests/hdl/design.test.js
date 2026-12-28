import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { createService } from '../../apps/server/index.js';
import { createClient } from '../../packages/client/index.js';
import { prepareDesign, replayDesign } from '../../packages/hdl/design.js';
import { checkDesignBinding } from '../../packages/workbench/design.js';

const fixture = (name) =>
  readFileSync(new URL('../../docs/evidence/hdl/' + name, import.meta.url), 'utf8');
const cases = [
  {
    kind: 'hierarchy',
    top: 'choose',
    params: ['MODE=1'],
    mode: 'packages',
    source: fixture('elaboration/choose.v').replaceAll('\n', '\r\n'),
  },
  {
    kind: 'sequential',
    top: 'capture',
    params: ['W=1'],
    mode: 'gates',
    source: fixture('registers/capture.sv'),
  },
  {
    kind: 'composition',
    top: 'pipeline',
    params: ['W=2'],
    mode: 'packages',
    source: fixture('composition/pipeline.sv'),
  },
];
const pipeline = cases[2];
async function launch(t, lean) {
  const { server, pairing } = createService({ lean });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const client = createClient(base);
  await client.pair(pairing);
  return { base, pairing, client };
}

test('only an explicit top, valid overrides, checker and matching drawing can be verified', () => {
  for (const spec of cases) {
    const { preview } = prepareDesign(spec);
    assert.equal(preview.diagram.document_id, spec.top);
    assert.deepEqual(prepareDesign(spec, preview.diagram).preview, preview);
    for (const patch of [
      { top: 'missing' },
      { params: ['W=1', 'W=2'] },
      { kind: 'shell' },
      { lean: 'inject' },
      { params: [{}] },
      { source: 'a'.repeat(1048577) },
    ])
      assert.throws(() => prepareDesign({ ...spec, ...patch }));
    assert.throws(() => prepareDesign(spec, null));
    assert.throws(() => prepareDesign({ ...spec, mode: 'ir' }, preview.diagram));
    assert.throws(() => prepareDesign(spec, { ...preview.diagram, source: { kind: 'photo' } }));
  }
  const scalar = {
    ...cases[1],
    top: 'count3',
    params: [],
    source: fixture('sequential/counter.sv'),
  };
  assert.throws(() => prepareDesign(scalar));
  assert.equal(prepareDesign({ ...scalar, mode: 'ir' }).preview.registers, 3);
});

test('paired design verification enforces stored revision and detects rewiring without Lean', async (t) => {
  const { client, base, pairing } = await launch(t, false);
  const { diagram } = await client.mapDesign(pipeline);
  const note = createClient(base);
  await note.pair(pairing, 'siyuan');
  const unavailable = { status: 'UNAVAILABLE' };
  assert.deepEqual(await note.verifyDesign(pipeline, diagram), unavailable);
  const view = { asset: crypto.randomUUID() };
  assert.deepEqual(await note.verifyDesign(pipeline, diagram, view), unavailable);
  await assert.rejects(note.verifyDesign(pipeline, diagram, { asset: 'invalid' }), {
    code: 'INVALID_REQUEST',
  });
  await assert.rejects(client.verifyDesign(pipeline, diagram, view), { code: 'INVALID_REQUEST' });
  await assert.rejects(note.call('design', { spec: pipeline, map: true, ...view }), {
    code: 'INVALID_REQUEST',
  });
  await assert.rejects(note.verifyDesign(pipeline, undefined), { code: 'INVALID_DESIGN' });
  const saved = await client.save({ title: 'pipe', project: { ir: diagram } });
  const id = saved.id;
  const paired = createClient(base);
  await paired.pair((await client.call('invite', { id })).code, 'dsh');
  await assert.rejects(paired.mapDesign(pipeline), { code: 'DOCUMENT_ONLY' });
  const route = 'documents/' + id + '/design';
  for (const extra of [{ map: true }, { ir: diagram }, { lean: 'inject' }])
    await assert.rejects(paired.call(route, { spec: pipeline, revision: 1, ...extra }), {
      code: 'INVALID_REQUEST',
    });
  assert.deepEqual(await paired.verifyDesign(pipeline, undefined, saved), unavailable);
  await assert.rejects(paired.verifyDesign({ ...pipeline, params: ['W=1'] }, undefined, saved), {
    code: 'INVALID_DESIGN',
  });
  diagram.components[1].terminals[2] = 'data_1';
  await assert.rejects(client.verifyDesign(pipeline, diagram), { code: 'INVALID_DESIGN' });
  const current = await client.save({ id, revision: 1, title: 'moved', project: saved.project });
  await assert.rejects(paired.verifyDesign(pipeline, undefined, saved), {
    code: 'REVISION_CONFLICT',
  });
  assert.deepEqual(await paired.verifyDesign(pipeline, undefined, current), unavailable);
});

const executablePath = process.env.SCHEMATIC_EDITOR_BROWSER;
const evidence = process.env.SCHEMATIC_DESIGN_EVIDENCE;
const capture16 = { ...cases[1], mode: 'packages', params: ['W=16'] };
for (const spec of [...cases, capture16])
  test(
    'browser generates a bound Lean proof for ' + (spec === capture16 ? 'capture16' : spec.kind),
    {
      skip: process.env.SCHEMATIC_TEST_PROOF !== '1' || !executablePath,
      timeout: 1500000,
    },
    async (t) => {
      const { client, pairing, base } = await launch(t);
      const browser = await chromium.launch({ executablePath, headless: true });
      t.after(() => browser.close());
      const page = await browser.newPage({ viewport: { width: 1440, height: 1024 } });
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(base);
      await page.fill('#code', pairing);
      await page.click('#pair');
      await page.waitForSelector('#canvas svg');
      await page.click('#designOpen');
      await page.selectOption('#designKind', spec.kind);
      await page.fill('#designTop', spec.top);
      await page.fill('#designParams', spec.params.join(' '));
      await page.selectOption('#designMode', spec.mode);
      await page.setInputFiles('#designFile', {
        name: spec.top + '.sv',
        mimeType: 'text/plain',
        buffer: Buffer.from(spec.source),
      });
      await page.waitForFunction(() => document.getElementById('designText').value.length > 0);
      await page.click('#designApply');
      async function download(button) {
        const [file] = await Promise.all([page.waitForEvent('download'), page.click(button)]);
        const bytes = readFileSync(await file.path());
        if (spec === capture16 && button === '#designDownload') {
          // The repository formatter indents JSON. Compare the browser's exact wire format.
          const archived = JSON.parse(fixture('design/capture16.design.json'));
          assert.deepEqual(bytes, Buffer.from(JSON.stringify(archived) + '\n'));
        }
        return JSON.parse(bytes);
      }
      async function complete() {
        await page.waitForSelector('#designApply:enabled', { timeout: 720000 });
        assert.match(await page.textContent('#designStatus'), /PROVED/);
        return download('#designDownload');
      }
      let cert = await complete();
      const target = await download('#designIR');
      const { diagram, instances } = prepareDesign(spec).preview;
      await checkDesignBinding(cert, cert.spec, diagram, null, target, instances);
      assert.deepEqual(cert.spec, spec);
      assert.equal(cert.format, 'hdl-design/3');
      assert.equal(
        cert.proofs.at(-1).suite,
        spec.kind === 'hierarchy' ? 'elaboration-json' : 'artifact-json',
      );
      const missing = structuredClone(cert);
      missing.proofs.pop();
      await assert.rejects(
        checkDesignBinding(missing, cert.spec, diagram, null, target, instances),
        /证明/,
      );
      assert.equal(cert.scope, spec.kind === 'hierarchy' ? 'source-ir' : 'source-ir-pins');
      await assert.rejects(
        checkDesignBinding(cert, { ...cert.spec, top: 'bad' }, diagram, null, target, instances),
      );
      await assert.rejects(
        checkDesignBinding(
          cert,
          cert.spec,
          diagram,
          null,
          { ...target, extra: 'changed' },
          instances,
        ),
      );
      await assert.rejects(
        replayDesign({ ...cert, spec: { ...cert.spec, source: spec.source + ' ' } }),
        /options changed/,
      );
      if (spec === capture16) {
        assert.deepEqual(
          cert.proofs.map(({ goals }) => goals.length),
          [16, 13, 14, 16],
        );
        assert.equal(diagram.components.length, 47);
        assert.equal(target.core.registers.length, 33);
        const crossed = structuredClone(diagram);
        const pin = crossed.components.find((c) => c.id === 'U17').terminals;
        assert.equal(pin[2], 'D32');
        pin[2] = 'D31';
        await assert.rejects(client.verifyDesign(spec, crossed), { code: 'INVALID_DESIGN' });
        await assert.rejects(replayDesign({ ...cert, diagram: crossed }));
        if (evidence)
          await page.locator('#design').screenshot({ path: join(evidence, 'capture16.png') });
      }
      if (spec.kind === 'composition') {
        await page.click('#designClose');
        if (evidence) await page.screenshot({ path: join(evidence, 'pipeline.png') });
        await page.click('#save');
        await page.locator('#state').filter({ hasText: 'r1' }).waitFor();
        await page.click('#designOpen');
        assert.ok(await page.isHidden('#designDownload'));
        await page.click('#designVerify');
        cert = await complete();
        const [row] = await client.list();
        const saved = await client.get(row.id);
        await checkDesignBinding(
          cert,
          cert.spec,
          saved.project.ir,
          { id: row.id, revision: 1 },
          target,
          instances,
        );
        await assert.rejects(
          checkDesignBinding(
            cert,
            cert.spec,
            diagram,
            { id: row.id, revision: 2 },
            target,
            instances,
          ),
        );
        const bad = structuredClone(cert);
        bad.binding.document.revision++;
        await assert.rejects(replayDesign(bad), /options changed/);
        if (evidence)
          await page.locator('#design').screenshot({ path: join(evidence, 'saved.png') });
        await client.save({ id: row.id, revision: 1, title: 'next', project: saved.project });
        await page.locator('#state').filter({ hasText: 'r2' }).waitFor();
      } else await page.fill('#designParams', 'W=3');
      assert.ok(await page.isHidden('#designDownload'));
      assert.deepEqual(errors, []);
      if (evidence)
        writeFileSync(
          join(evidence, (spec === capture16 ? 'capture16' : spec.kind) + '.design.json'),
          JSON.stringify(cert, null, 2) + '\n',
          { flag: 'wx' },
        );
    },
  );

test('an instance table without a drawing proves the machine but cannot claim pin coverage', async () => {
  const cert = JSON.parse(fixture('design/without-diagram.design.json'));
  const { spec, diagram } = cert;
  assert.deepEqual(spec, { ...pipeline, mode: 'ir' });
  const { target, instances } = prepareDesign(spec).preview;
  const check = () => checkDesignBinding(cert, spec, null, null, target, instances);
  await check();
  assert.equal(diagram, null);
  assert.equal(cert.scope, 'source-ir');
  assert.deepEqual(
    cert.proofs.map((p) => p.suite),
    ['composition', 'temporal-json', 'artifact-json'],
  );
  assert.equal(cert.proofs.at(-1).record.components, 0);
  assert.equal(cert.binding.hashes['diagram.json'], undefined);
  cert.scope = 'source-ir-pins';
  await assert.rejects(check(), /不匹配/);
  cert.scope = 'source-ir';
  cert.proofs.pop();
  await assert.rejects(check(), /不匹配/);
});

test('downloaded proofs must bind a present IR digest and the selected parameters', async () => {
  for (const { kind } of cases) {
    const cert = JSON.parse(fixture('design/' + kind + '.design.json'));
    const { spec, diagram, binding } = cert;
    const { preview } = prepareDesign(spec, diagram);
    const check = () =>
      checkDesignBinding(cert, spec, diagram, binding.document, undefined, preview.instances);
    await check();
    await checkDesignBinding(
      cert,
      spec,
      diagram,
      binding.document,
      preview.target,
      preview.instances,
    );
    assert.equal(cert.format, 'hdl-design/3');
    const missing = structuredClone(cert);
    missing.proofs.pop();
    await assert.rejects(
      checkDesignBinding(
        missing,
        spec,
        diagram,
        binding.document,
        preview.target,
        preview.instances,
      ),
      /不匹配/,
    );
    if (spec.kind !== 'hierarchy') {
      for (const change of [
        (p) => p.axioms.push('sorryAx'),
        (p) => p.record.components++,
        (p) => p.record.paths.push('extra'),
        (p) => p.goals.splice(p.goals.indexOf('ArtifactProof.correct'), 1),
        (p) => (p.record.hashes['diagram.json'] = '0'.repeat(64)),
        (p) => (p.record.hashes['sequential.json'] = '0'.repeat(64)),
      ]) {
        const forged = structuredClone(cert);
        change(forged.proofs.at(-1));
        await assert.rejects(
          checkDesignBinding(
            forged,
            spec,
            diagram,
            binding.document,
            preview.target,
            preview.instances,
          ),
          /不匹配/,
        );
      }
    }
    const param = spec.params[0].split('=')[0];
    const { parameters } = cert.proofs[0].record;
    parameters[param]++;
    await assert.rejects(check(), /证明/);
    parameters[param]--;
    const key = kind === 'hierarchy' ? 'logic.json' : 'sequential.json';
    delete binding.hashes[key];
    for (const { record } of cert.proofs) {
      if (record.hashes) delete record.hashes[key];
      else delete record.logic;
    }
    await assert.rejects(check(), /证明/);
  }
});

test(
  'the paired proof API preserves partial coverage and per-output replay',
  {
    skip: process.env.SCHEMATIC_TEST_PROOF !== '1',
    timeout: 600000,
  },
  async (t) => {
    const { importVerilog } = await import('../../packages/hdl/import.js');
    const { replayCones } = await import('../../packages/hdl/proof-cones.js');
    const { checkBinding } = await import('../../packages/workbench/verification.js');
    const { client } = await launch(t);
    const { ir, contract } = importVerilog(fixture('scaled/neighbors.v'), 'gates');
    const options = { style: 'structural', contract, reference: fixture('scaled/reverse.v') };
    const data = await client.prove(ir, options);
    const result = data.verification.generated;
    assert.equal(result.status, 'PARTIAL');
    const cert = result.certificate;
    assert.deepEqual(
      cert.outputs.filter((v) => v.status === 'UNKNOWN').map((v) => [v.name, v.reason]),
      [['Z', 'SUPPORT_LIMIT']],
    );
    await checkBinding(data, ir, options);
    const single = await replayCones(cert, { outputs: ['Y11'] });
    assert.equal(single.status, 'PARTIAL');
    assert.deepEqual(
      single.certificate.outputs.map((v) => [v.name, v.status]),
      [['Y11', 'PROVED']],
    );
    result.status = 'PROVED';
    await assert.rejects(checkBinding(data, ir, options), /证书/);
    result.status = 'PARTIAL';
    const last = cert.outputs.at(-1);
    [cert.outputs[0].name, last.name] = [last.name, cert.outputs[0].name];
    await assert.rejects(checkBinding(data, ir, options), /证书/);
  },
);
