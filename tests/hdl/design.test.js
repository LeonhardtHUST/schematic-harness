import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { rotatedFixture, selectedFixture } from '../../formal/lean/nested/pipeline.mjs';
import { createService } from '../../apps/server/index.js';
import { createClient } from '../../packages/client/index.js';
import { boundDesignFiles, prepareDesign, replayDesign } from '../../packages/hdl/design.js';
import { checkSequentialDiagram } from '../../packages/hdl/sequential-diagram.js';
import { emitRegisterBank } from '../../packages/hdl/sequential-registers.js';
import { emitSequential } from '../../packages/hdl/sequential.js';
import { runVectorTrace } from '../../packages/logic/sequential-vector.js';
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
const edge = {
  ...cases[1],
  top: 'edge_capture',
  params: ['W=34'],
  mode: 'packages',
  source: fixture('design/edge.sv'),
};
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
function accumulator(top, width) {
  return {
    kind: top === 'toggle' ? 'sequential' : 'composition',
    top,
    params: ['W=' + width],
    mode: 'packages',
    source: fixture('nested/' + top + '.sv'),
  };
}
function nestedDrawing(top, width) {
  return {
    ...pipeline,
    top,
    params: ['W=' + width],
    source:
      fixture('nested/tower.sv') +
      (top === 'tower' ? '' : fixture('nested/rack.sv')) +
      (top === 'panel' ? fixture('nested/panel.sv') : ''),
  };
}
test('the next width of each large sequential drawing still enforces the 100-package limit', () => {
  for (const spec of [
    { ...cases[1], mode: 'packages', params: ['W=35'] },
    accumulator('toggle', 133),
    accumulator('duo', 67),
    nestedDrawing('tower', 34),
    nestedDrawing('rack', 17),
    nestedDrawing('panel', 13),
  ]) {
    assert.throws(() => prepareDesign(spec), /图稿超过 100 个器件的绘图上限/, spec.top);
    assert.ok(prepareDesign({ ...spec, mode: 'ir' }).preview.registers > 0);
  }
});
function edgeTrace() {
  const zero = '0'.repeat(34);
  const ones = '1'.repeat(34);
  const high = '1' + '0'.repeat(33);
  const low = '0'.repeat(33) + '1';
  const sample = (en, data) => ({ event: 'edge', inputs: { rst_n: 1, en, data } });
  const trace = {
    initial: { q: ones, stage: zero, tag: 1, changed: 1, previous: 1 },
    events: [
      { event: 'assert', inputs: { rst_n: 0, en: 1, data: high } },
      sample(1, high),
      sample(1, low),
      sample(0, zero),
      sample(1, zero),
      sample(1, high),
    ],
  };
  const expected = [
    { q: zero, tag: 0, changed: 0, previous: 0 },
    { q: ones, tag: 1, changed: 1, previous: 0 },
    { q: high, tag: 1, changed: 0, previous: 1 },
    { q: high, tag: 0, changed: 1, previous: 0 },
    { q: low, tag: 1, changed: 1, previous: 1 },
    { q: zero, tag: 1, changed: 0, previous: 1 },
  ];
  return { trace, expected };
}

test('the 100-package drawing samples enable changes before updating the history register', () => {
  const { target, diagram } = prepareDesign(edge).preview;
  const { readback, bits } = checkSequentialDiagram(target, diagram);
  assert.equal(diagram.components.length, 100);
  assert.equal(diagram.components.filter((c) => c.value === 'SN74HC74N').length, 36);
  assert.equal(bits.length, 71);
  const { trace, expected } = edgeTrace();
  for (const ir of [target, readback])
    assert.deepEqual(
      runVectorTrace(ir, trace).map(({ outputs }) => outputs),
      expected,
    );
  // Extend the history by exactly one dual-register package, with no extra logic.
  const source = edge.source
    .replace('previous);', 'previous, older, oldest);')
    .replace("previous <= 1'b0;", "previous <= 1'b0; older <= 1'b0; oldest <= 1'b0;")
    .replace('previous <= changed;', 'previous <= changed; older <= previous; oldest <= older;');
  const { registers, gates } = prepareDesign({ ...edge, source, mode: 'ir' }).preview;
  assert.deepEqual([registers, gates], [73, 273]);
  assert.throws(() => prepareDesign({ ...edge, source }), /图稿超过 100 个器件的绘图上限/);
});
test(
  'Icarus checks the source, readback and register bank of the 100-package drawing',
  {
    skip: process.env.SCHEMATIC_TEST_HDL !== '1',
  },
  (t) => {
    const cwd = mkdtempSync(join(tmpdir(), 'edge-capture-'));
    t.after(() => rmSync(cwd, { force: true, recursive: true }));
    const { target, diagram } = prepareDesign(edge).preview;
    const { readback, bank } = checkSequentialDiagram(target, diagram);
    const { trace, expected } = edgeTrace();
    const rows = expected.map(({ q, tag, changed, previous }) => q + tag + changed + previous);
    const stimulus = trace.events
      .map(({ event, inputs: { rst_n, en, data } }) =>
        [
          `rst_n=${rst_n}; en=${en}; data=34'b${data}; #1;`,
          event === 'edge' ? 'clk=1; #1;' : '',
          '$display("%b%b%b%b",q,tag,changed,previous); clk=0; #1;',
        ].join('\n'),
      )
      .join('\n');
    writeFileSync(join(cwd, 'model.sv'), fixture('registers/SN74HC74N.sv'));
    function simulate(source, original = false) {
      writeFileSync(join(cwd, 'dut.sv'), source);
      writeFileSync(
        join(cwd, 'tb.sv'),
        `module tb;
      logic clk, rst_n, en;
      logic [2:35] data;
      wire [33:0] q;
      wire tag, changed, previous;
      edge_capture ${original ? '#(.W(34))' : ''} dut(.*);
      initial begin
        clk=0; rst_n=1; #1;
        ${stimulus}
      end
    endmodule`,
      );
      const options = { cwd, encoding: 'utf8', timeout: 30000 };
      const base = process.env.IVERILOG_BASE;
      execFileSync(
        'iverilog',
        [
          ...(base ? ['-B', base] : []),
          '-g2012',
          '-s',
          'tb',
          '-o',
          'edge.vvp',
          'dut.sv',
          'model.sv',
          'tb.sv',
        ],
        options,
      );
      return execFileSync('vvp', ['edge.vvp'], options).trim().split(/\r?\n/);
    }
    assert.deepEqual(simulate(edge.source, true), rows);
    assert.deepEqual(simulate(emitSequential(readback)), rows);
    assert.deepEqual(simulate(emitRegisterBank(target, bank)), rows);
    const bypass = simulate(
      edge.source.replace('previous <= changed;', 'previous <= tag ^ en;'),
      true,
    );
    assert.equal(bypass.length, rows.length);
    assert.equal(bypass[0], rows[0]);
    assert.notEqual(bypass[1], rows[1]);
    assert.equal(bypass[1], rows[1].slice(0, -1) + '1');
  },
);
const drawings = [
  ...cases.map((spec) => [spec.kind, () => spec]),
  ...[16, 24, 32, 34].map((width) => [
    'capture' + width,
    () => ({ ...cases[1], mode: 'packages', params: ['W=' + width] }),
  ]),
  ...[8, 16, 24, 32, 33].map((width) => ['tower' + width, () => nestedDrawing('tower', width)]),
  ...[4, 8, 12, 16].map((width) => ['rack' + width, () => nestedDrawing('rack', width)]),
  ...[3, 12].map((width) => ['panel' + width, () => nestedDrawing('panel', width)]),
  ...[
    ['rotated8', rotatedFixture],
    ['selected8', selectedFixture],
  ].map(([name, make]) => [
    name,
    () => ({ ...nestedDrawing('tower', 8), source: make().files['source.sv'] }),
  ]),
  ['edge34', () => edge],
  ...[128, 132].map((width) => ['toggle' + width, () => accumulator('toggle', width)]),
  ...[64, 66].map((width) => ['duo' + width, () => accumulator('duo', width)]),
];
for (const [name, input] of drawings)
  test(
    'browser generates a bound Lean proof for ' + name,
    {
      skip: process.env.SCHEMATIC_TEST_PROOF !== '1' || !executablePath,
      timeout: 1500000,
    },
    async (t) => {
      const spec = input();
      const wide = name !== spec.kind;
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
        const parsed = JSON.parse(bytes);
        if (wide && button === '#designDownload') {
          // The archive is indented. Check the exact bytes served to the browser.
          const expected = evidence
            ? parsed
            : JSON.parse(fixture('design/' + name + '-indexed.design.json'));
          assert.deepEqual(bytes, Buffer.from(JSON.stringify(expected) + '\n'));
        }
        return parsed;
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
      if (wide) {
        const nested = spec.kind === 'composition';
        assert.deepEqual(
          cert.proofs.map(({ goals }) => goals.length),
          [nested ? 20 : 16, 13, 14, 16],
        );
        if (nested) {
          assert.deepEqual(
            cert.proofs[0].record.paths,
            instances.map((row) => row.path),
          );
          const changed = structuredClone(instances);
          changed.at(-1).connections.clk = 'rst_n';
          await assert.rejects(checkDesignBinding(cert, cert.spec, diagram, null, target, changed));
        } else {
          const width = Number(spec.params[0].slice(2));
          // Connecting previous to D35 would bypass the changed register.
          const [states, id, from, to] =
            spec === edge
              ? [71, 'U19', 'changed', 'D35']
              : spec.top === 'toggle'
                ? [width, 'U' + width / 2, 'D' + (width - 1), 'D' + (width - 2)]
                : [2 * width + 1, 'U' + (width + 1), 'D' + 2 * width, 'D' + (2 * width - 1)];
          assert.equal(target.core.registers.length, states);
          const crossed = structuredClone(diagram);
          const pin = crossed.components.find((c) => c.id === id).terminals;
          assert.equal(pin[2], from);
          pin[2] = to;
          await assert.rejects(client.verifyDesign(spec, crossed), { code: 'INVALID_DESIGN' });
          await assert.rejects(replayDesign({ ...cert, diagram: crossed }));
        }
        if (evidence)
          await page.locator('#design').screenshot({ path: join(evidence, name + '-indexed.png') });
      }
      if (spec === pipeline) {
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
      } else await page.fill('#designParams', spec.params[0] === 'W=3' ? 'W=4' : 'W=3');
      assert.ok(await page.isHidden('#designDownload'));
      assert.deepEqual(errors, []);
      if (evidence)
        writeFileSync(
          join(evidence, name + (wide ? '-indexed' : '') + '.design.json'),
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

test('workbench and offline preflight require the exact hdl-design/3 fields', async () => {
  const cert = JSON.parse(fixture('design/composition.design.json'));
  const { spec, diagram, binding } = cert;
  const { preview, files } = prepareDesign(spec, diagram);
  const check = (record) =>
    checkDesignBinding(record, spec, diagram, binding.document, preview.target, preview.instances);
  const reverse = (obj) => Object.fromEntries(Object.entries(obj).reverse());
  const reordered = reverse(cert);
  reordered.binding = reverse(binding);
  reordered.proofs = cert.proofs.map(reverse);
  await check(reordered);
  assert.deepEqual(await boundDesignFiles(reordered), files);

  for (const change of [
    (c) => (c.status = 'REFUTED'),
    (c) => (c.binding.extra = true),
    ...cert.proofs.map((_, i) => (c) => (c.proofs[i].extraProof = true)),
    (c) => delete c.scope,
    (c) => delete c.binding.document,
    (c) => delete c.proofs.at(-1).record,
  ]) {
    const altered = structuredClone(cert);
    change(altered);
    await assert.rejects(check(altered), /不匹配/);
    await assert.rejects(boundDesignFiles(altered), /不匹配|options changed/);
  }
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
    // Add an AND outside the parity fragment so one output stays SUPPORT_LIMIT.
    const reference = fixture('scaled/reverse.v').replace('Z = X23 ^', 'Z = (X23 & X23) ^');
    const options = { style: 'structural', contract, reference };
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

test(
  'a concrete Z mismatch preserves the paired proof of every neighbor',
  { skip: process.env.SCHEMATIC_TEST_PROOF !== '1', timeout: 600000 },
  async (t) => {
    const { importVerilog } = await import('../../packages/hdl/import.js');
    const { replayCones } = await import('../../packages/hdl/proof-cones.js');
    const { checkBinding } = await import('../../packages/workbench/verification.js');
    const { client } = await launch(t);
    const { ir, contract } = importVerilog(fixture('scaled/neighbors.v'), 'gates');
    const reference = fixture('scaled/reverse.v').replace('Z = X23 ^', 'Z = (X23 & X22) ^');
    const options = { style: 'structural', contract, reference };
    const data = await client.prove(ir, options);
    const result = data.verification.generated;
    assert.equal(data.verification.comparison.status, 'UNKNOWN');
    assert.equal(result.scope, 'diagram-export-reference');
    assert.equal(result.status, 'PARTIAL');
    const cert = result.certificate;
    assert.equal(cert.complete, false);
    const names = Array.from({ length: 24 }, (_, i) => 'X' + i);
    const z = { name: 'Z', support: [...names].sort(), status: 'UNKNOWN', reason: 'SUPPORT_LIMIT' };
    assert.deepEqual(
      cert.outputs.filter((p) => p.status !== 'PROVED'),
      [z],
    );
    assert.deepEqual(
      cert.outputs
        .filter((p) => p.status === 'PROVED')
        .map((p) => p.name)
        .sort(),
      names.map((_, i) => 'Y' + i).sort(),
    );
    await checkBinding(data, ir, options);

    // Supply an external diagnostic. The planner skips Z before witness search.
    const inputs = Object.fromEntries(names.map((name) => [name, Number(name === 'X23')]));
    const diagnostic = structuredClone(data);
    const row = { output: 'Z', inputs, actual: 1, reference: 0 };
    diagnostic.verification.generated.counterexample = row;
    await checkBinding(diagnostic, ir, options);
    for (const change of [{ inputs: { ...inputs, X23: 0 } }, { output: 'Y22' }]) {
      diagnostic.verification.generated.counterexample = { ...row, ...change };
      await assert.rejects(checkBinding(diagnostic, ir, options), /反例/);
    }

    const good = await replayCones(cert, { outputs: ['Y22'] });
    assert.equal(good.status, 'PARTIAL');
    assert.deepEqual(good.certificate.outputs, [cert.outputs.find((p) => p.name === 'Y22')]);
    const limited = await replayCones(cert, { outputs: ['Z'] });
    assert.equal(limited.status, 'UNKNOWN');
    assert.deepEqual(limited.certificate.outputs, [z]);
    assert.equal(limited.certificate.complete, false);

    const promoted = cert.outputs.find((p) => p.name === 'Z');
    promoted.status = 'PROVED';
    delete promoted.reason;
    await assert.rejects(checkBinding(data, ir, options), /证书/);
    await assert.rejects(replayCones(cert, { outputs: ['Y22'], lean: 'must-not-run' }), /binding/);
  },
);
