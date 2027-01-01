import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  examples,
  idleFault,
  wideExamples,
  parityExamples,
  specimen,
  text,
  verifiedFile,
} from '../../formal/lean/scaled/specimens.mjs';
import { importVerilog } from '../../packages/hdl/import.js';
import {
  checkBatches,
  planCones,
  proveCones,
  replayCones,
} from '../../packages/hdl/proof-cones.js';
import { candidate } from '../../packages/hdl/proof.js';
import { evaluateLogic, topologicalNodes } from '../../packages/logic/index.js';
import { createOperations } from '../../packages/protocol/operations.js';
import { checkBinding } from '../../packages/workbench/verification.js';

const hash = (value) => createHash('sha256').update(value).digest('hex');
const baseline = JSON.parse(text('pinch96.proof.json'));
const hashes = { ...baseline.hashes };
for (const mod of ['ConeActual', 'ConeInputs', 'ConeCircuit', 'ConePrepared', 'ConePrune']) {
  const name = mod + '.lean';
  hashes[name] = hash(
    readFileSync(new URL('../../formal/lean/scaled/wide/' + name, import.meta.url)),
  );
}

if (process.env.SCHEMATIC_TEST_HDL === '1')
  test('Icarus checks both good designs and faults against arithmetic predictions', () => {
    const script = new URL('../../formal/lean/scaled/simulate-independent.mjs', import.meta.url);
    const lines = execFileSync(process.execPath, [fileURLToPath(script)], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 240000,
    });
    const rows = lines
      .trim()
      .split(/\r?\n/)
      .map((line) => JSON.parse(line));
    // Freeze coverage as well as results. The runner checks every sampled bit.
    assert.deepEqual(rows, [
      { name: 'pinch72', vectors: 146, wrongSpec: 73, wrongWire: 4 },
      { name: 'pinch96', vectors: 194, wrongSpec: 97, wrongWire: 4 },
      { name: 'arbiter', vectors: 514, wrongSpec: 2, wrongWire: 257 },
      { name: 'arbiter15', vectors: 65538, wrongSpec: 2, wrongWire: 32769 },
      {
        name: 'arbiter16',
        vectors: 131074,
        wrongSpec: 2,
        wrongWire: 65537,
        disabled: 2,
        enabled: 1,
      },
      { name: 'arbiter32', vectors: 1062, wrongSpec: 2, wrongWire: 64 },
      { name: 'busy96', vectors: 194, wrongSpec: 1, wrongWire: 96 },
      { name: 'parity96', vectors: 194, wrongSpec: 97, wrongWire: 97 },
      { name: 'enable96', vectors: 384, wrongSpec: 96, wrongWire: 96 },
      { name: 'fanin256', vectors: 259, wrongSpec: 2 },
      { name: 'parity256', vectors: 514, wrongSpec: 257 },
    ]);
  });

function outputFault(name) {
  const { ir, contract } = importVerilog(text(name + '.v'), 'gates');
  const [output, pin, before, after] = {
    busy96: ['idle', 95, 'idle = low & ~X95;', 'idle = low;'],
    parity96: ['even', 95, '~(lower ^ upper)', '~(lower ^ upper ^ X95)'],
    enable96: ['enabled', 94, '(X94 & X95)', 'X94'],
  }[name];
  const spec = text(name + '.spec.v');
  const reference = spec.replace(before, after);
  assert.notEqual(reference, spec);
  const inputs = Object.fromEntries(
    Array.from({ length: 96 }, (_, i) => ['X' + i, Number(i === pin)]),
  );
  return {
    ir,
    contract,
    reference,
    counterexample: { output, inputs, actual: 0, reference: 1 },
    certificate: JSON.parse(text(name + '.fault.proof.json')),
  };
}

test('the browser replays the diagnostic on the bound sources with or without a partial proof', async () => {
  const { ir, contract, reference, certificate, counterexample } = outputFault('busy96');
  const options = { style: 'structural', contract, reference };
  const { data } = await createOperations({}).operate({
    action: 'verilog',
    ir,
    options: { style: options.style, contract, verify: { reference } },
  });
  const scope = 'diagram-export-reference';
  for (const proof of [
    { status: 'PARTIAL', certificate },
    { status: 'UNKNOWN', outputs: certificate.outputs.filter((p) => p.name === 'idle') },
  ]) {
    const generated = { ...proof, scope, counterexample };
    data.verification.generated = generated;
    await checkBinding(data, ir, options);
    // A diagnostic jump must not trust either response's unbound metadata.
    for (const alter of [
      (d) => (d.origins.G96.component = 'G1'),
      (d) => (d.origins.G96.pins.Y = 'A'),
      (d) => (d.nodes.G96.line = 1),
      (d) => delete d.origins.G96,
      (d) => delete d.nodes.G96,
    ]) {
      const altered = structuredClone(data);
      alter(altered);
      const preview = await checkBinding(altered, ir, options);
      assert.deepEqual(preview.origins.G96, data.origins.G96);
      assert.equal(preview.nodes.G96.line, 292);
      assert.equal(preview.verification.generated.counterexample.actual, 0);
    }
    for (const change of [
      { output: 'busy' },
      { inputs: { ...counterexample.inputs, X95: 0 } },
      { inputs: { X95: 1 } },
      { actual: 1, reference: 0 },
      { reference: 0 },
    ]) {
      generated.counterexample = { ...counterexample, ...change };
      await assert.rejects(checkBinding(data, ir, options), /反例|missing input/);
    }
  }
});

test('a different parity source or a scalar proof label cannot promote a partial proof', async () => {
  const { ir, contract, reference, certificate } = outputFault('parity96');
  const style = 'structural';
  const { data } = await createOperations({}).operate({
    action: 'verilog',
    ir,
    options: { style, contract, verify: { reference } },
  });
  const check = (proof, status = 'PROVED') => {
    data.verification.generated = { status, scope: 'diagram-export-reference', certificate: proof };
    return checkBinding(data, ir, { style, contract, reference });
  };
  await check(certificate, 'PARTIAL');
  const mixed = JSON.parse(text(verifiedFile('parity96')));
  mixed.reference = reference;
  mixed.hashes['reference.v'] = hash(reference);
  await assert.rejects(check(mixed), /证书/);
  const scalar = structuredClone(certificate);
  scalar.format = 'hdl-proof/1';
  scalar.goals = ['UserCircuit.correct', 'Pins.bound'];
  delete scalar.outputs;
  delete scalar.complete;
  await assert.rejects(check(scalar), /证书/);
});

test('workbench requires the complete goal and module lists for each cone checker', async () => {
  for (const [name, file] of [
    ['pinch', 'pinch.proof.json'],
    ['pinch72', 'pinch72.proof.json'],
    ['arbiter16', 'arbiter16.spec.proof.json'],
    ['arbiter16', 'arbiter16.split.proof.json'],
    ['busy96', 'busy96.fault.proof.json'],
    ['parity96', 'parity96.spec.proof.json'],
    ['parity96', 'parity96.fault.proof.json'],
    ['enable96', 'enable96.spec.proof.json'],
    ['enable96', 'enable96.fault.proof.json'],
  ]) {
    const { ir, contract } = importVerilog(text(name + '.v'), 'gates');
    const certificate = JSON.parse(text(file));
    const reference = certificate.reference ?? undefined;
    const style = 'structural';
    const { data } = await createOperations({}).operate({
      action: 'verilog',
      ir,
      options: { style, contract, verify: { reference } },
    });
    const status = certificate.complete ? 'PROVED' : 'PARTIAL';
    const scope = reference ? 'diagram-export-reference' : 'diagram-export';
    const check = (proof) => {
      data.verification.generated = { status, scope, certificate: proof };
      return checkBinding(data, ir, { style, contract, reference });
    };
    await check(certificate);
    for (const goal of certificate.goals)
      await assert.rejects(
        check({ ...certificate, goals: certificate.goals.filter((g) => g !== goal) }),
        /证书/,
        goal,
      );
    for (const key of Object.keys(certificate.hashes).filter((k) => k.endsWith('.lean'))) {
      const hashes = { ...certificate.hashes };
      delete hashes[key];
      await assert.rejects(check({ ...certificate, hashes }), /证书/, key);
    }
    for (const digest of [null, 'wrong', certificate.hashes['ConeInputs.lean']]) {
      const hashes = { ...certificate.hashes, 'ConeAudit.lean': digest };
      await assert.rejects(check({ ...certificate, hashes }), /证书/);
    }
    if (certificate.hashes['ConeParity.lean']) {
      const hashes = {
        ...certificate.hashes,
        'ConeParity.lean': hash('unrecognized parity checker'),
      };
      await assert.rejects(check({ ...certificate, hashes }), /证书/);
    }
    const goals = [...certificate.goals, 'ConeAudit.binding'];
    const hashes = { ...certificate.hashes, 'Extra.lean': hash('extra module') };
    await assert.rejects(check({ ...certificate, goals }), /证书/);
    await assert.rejects(check({ ...certificate, hashes }), /证书/);
    // Removing a whole optional group must not select a weaker checker.
    for (const key of ['ConeSplit', 'ConeActual']) {
      if (!certificate.hashes[key + '.lean']) continue;
      const reduced = { ...certificate, hashes: { ...certificate.hashes } };
      reduced.goals = certificate.goals.filter((g) => !/^(ConeSplit|Literals)\./.test(g));
      const drop = ['ConeSplit', 'ConeLiterals'];
      if (key === 'ConeActual') drop.push('ConeActual', 'ConePrune', 'ConePrepared');
      for (const mod of drop) delete reduced.hashes[mod + '.lean'];
      await assert.rejects(check(reduced), /证书/, key);
    }
  }
});

test('the parity enable may come from the reference but must gate every AND', async () => {
  const { files } = await specimen('enable96');
  const actual = files['actual.v'];
  const reference = files['reference.v'];
  const ports = (graph) => planCones(graph).find((p) => p.name === 'enabled');
  const first = ports(files);
  assert.equal(first.support.length, 96);
  assert.equal(first.reason, undefined);
  assert.deepEqual(ports(candidate(reference, undefined, actual)), first);
  const changed = reference.replace('(X94 & X95)', '(X94 & X93)');
  assert.deepEqual(ports(candidate(actual, undefined, changed)), {
    ...first,
    reason: 'SUPPORT_LIMIT',
  });
});

if (process.env.SCHEMATIC_TEST_PROOF === '1') {
  test('dropping a gated term fails only on a high enable and high X94', async () => {
    const { files, physical } = await specimen('enable96');
    const faulty = files['reference.v'].replace('(X94 & X95)', "1'b0");
    const { diagram } = JSON.parse(files['candidate.json']);
    const altered = candidate(files['actual.v'], diagram, faulty);
    assert.deepEqual(planCones(altered), planCones(files));
    const options = { lean: process.env.SCHEMATIC_LEAN };
    const run = await proveCones(altered, { ...options, physical });
    assert.equal(run.status, 'PARTIAL');
    assert.deepEqual(
      run.certificate.outputs.map((p) => [p.name, p.status]),
      [
        ['enabled', 'UNKNOWN'],
        ['odd', 'PROVED'],
      ],
    );
    assert.deepEqual(run.counterexample, {
      output: 'enabled',
      inputs: Object.fromEntries(Array.from({ length: 96 }, (_, i) => ['X' + i, Number(i >= 94)])),
      actual: 0,
      reference: 1,
    });
    assert.deepEqual((await replayCones(run.certificate, options)).certificate, run.certificate);
  });

  test('shared 256-bit fanout leaves the counterexample budget for the faulty output', async () => {
    const source = text('parity256.v')
      .replace('output Y);', 'output Y0, Y1, Y2, Y3, Z); wire Q;')
      .replace('assign Y =', 'assign Q =')
      .replace(
        'endmodule',
        'assign Y0=Q; assign Y1=Q; assign Y2=Q; assign Y3=Q; assign Z=D0 & D1; endmodule',
      );
    // Reorder one pair in the shared tree. All four outputs have the
    // same two roots, but those roots are not structurally identical.
    const reference = source.replace('D0^D1', 'D1^D0').replace('D0 & D1', 'D0 & D2');
    const files = candidate(source, undefined, reference);
    const run = await proveCones(files, { lean: process.env.SCHEMATIC_LEAN });
    assert.equal(run.status, 'PARTIAL');
    assert.deepEqual(
      run.certificate.outputs.filter((p) => p.status === 'PROVED').map((p) => p.name),
      ['Y0', 'Y1', 'Y2', 'Y3'],
    );
    assert.deepEqual(run.counterexample, {
      output: 'Z',
      inputs: Object.fromEntries(
        Array.from({ length: 256 }, (_, i) => ['D' + i, Number(i === 0 || i === 2)]),
      ),
      actual: 0,
      reference: 1,
    });
  });

  test('an unstaged three-input cone reports a full input row after a failed Lean check', async () => {
    const names = Array.from({ length: 18 }, (_, i) => 'X' + i);
    const source = 'module m(input ' + names + ', output Y); assign Y=X0 & X1; endmodule';
    const files = candidate(source, undefined, source.replace(' & X1', ' & X2'));
    const result = await proveCones(files, { lean: process.env.SCHEMATIC_LEAN });
    assert.equal(result.status, 'UNKNOWN');
    assert.equal(result.reason, 'CHECK_FAILED');
    assert.deepEqual(result.counterexample, {
      output: 'Y',
      inputs: Object.fromEntries(names.map((name, i) => [name, Number(i === 0 || i === 2)])),
      actual: 0,
      reference: 1,
    });
  });
}

if (process.env.SCHEMATIC_TEST_PROOF === '1' && process.env.SCHEMATIC_EDITOR_BROWSER) {
  async function openFault(t, { ir, contract, reference }) {
    const { chromium } = await import('playwright-core');
    const { createService } = await import('../../apps/server/index.js');
    const { server, pairing } = createService();
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => {
      server.closeAllConnections();
      server.close();
    });
    const browser = await chromium.launch({
      executablePath: process.env.SCHEMATIC_EDITOR_BROWSER,
    });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1460, height: 1024 } });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto('http://127.0.0.1:' + server.address().port);
    await page.fill('#code', pairing);
    await page.click('#pair');
    await page.waitForSelector('#canvas svg');
    await page.setInputFiles('#file', {
      name: 'fault.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(ir)),
    });
    await page.waitForFunction(() => document.querySelector('#title').value === 'fault');
    await page.click('#save');
    await page.locator('#state').filter({ hasText: 'r1' }).waitFor();
    await page.click('#hdlOpen');
    await page.fill('#hdlContract', JSON.stringify(contract));
    await page.selectOption('#hdlStyle', 'structural');
    await page.setInputFiles('#hdlReference', {
      name: 'fault.v',
      mimeType: 'text/plain',
      buffer: Buffer.from(reference),
    });
    await page.locator('#hdlReferenceName').filter({ hasText: 'fault.v' }).waitFor();
    await page.click('#hdlPreview');
    await page.waitForSelector('#hdlDownload:enabled');
    assert.match(await page.textContent('#hdlChecks'), /参考文件与导出回读\s+UNKNOWN/);
    await page.waitForFunction(
      () => {
        const status = document.getElementById('hdlProofStatus').textContent;
        return status && !status.includes('正在');
      },
      null,
      { timeout: 450000, polling: 500 },
    );
    async function download(selector) {
      const [file] = await Promise.all([page.waitForEvent('download'), page.click(selector)]);
      return JSON.parse(readFileSync(await file.path()));
    }
    t.after(() => assert.deepEqual(errors, []));
    return { page, download };
  }
  for (const name of ['busy96', ...parityExamples])
    test(
      'the saved 96-input diagram shows a replayed cone counterexample and locates the output pin for ' +
        name,
      { timeout: 540000 },
      async (t) => {
        const fixture = outputFault(name);
        const { certificate, counterexample } = fixture;
        const { page, download } = await openFault(t, fixture);
        assert.match(await page.textContent('#hdlProofStatus'), /仅证明部分输出，回读发现差异/);
        const high = name === 'enable96' ? 'X94' : 'X95';
        assert.match(
          await page.textContent('#hdlChecks'),
          new RegExp('回读反例\\s+' + high + ' 为 1，其余为 0'),
        );
        assert.match(
          await page.textContent('#hdlDifferences'),
          new RegExp(counterexample.output + '\\s+参考 1，导出 0，驱动 G96'),
        );
        assert.deepEqual(await download('#hdlProofDownload'), certificate);
        const receipt = await download('#hdlReceipt');
        assert.equal(receipt.binding.document.revision, 1);
        assert.deepEqual(receipt.coneCounterexample, counterexample);
        await page.getByRole('button', { name: '导出第 292 行' }).click();
        assert.match(
          await page
            .locator('#hdlSource')
            .evaluate((e) => e.value.slice(e.selectionStart, e.selectionEnd)),
          name === 'enable96' ? /and \(G96, X95, G95\)/ : /not \(G96, G95\)/,
        );
        await page.getByRole('button', { name: '定位引脚 G96.Y' }).click();
        await page.waitForSelector('[data-highlight="G96.Y"]');
        assert.match(
          await page.textContent('#canvas output'),
          new RegExp(high + '.*' + counterexample.output + '.*G96\\.Y'),
        );
        await page.click('#hdlOpen');
        assert.equal(await page.textContent('#hdlChecks'), '');
        assert.equal(await page.textContent('#hdlDifferences'), '');
        assert.ok(await page.isHidden('#hdlProofDownload'));
      },
    );

  for (const width of [17, 18])
    test(
      'one wrong ' + width + '-input output has a replayable row and no proof download',
      { timeout: 540000 },
      async (t) => {
        const names = Array.from({ length: width }, (_, i) => 'X' + i);
        const prefix = 'module match_bits(input ' + names.join(',') + ', output Y); assign Y = ';
        const source =
          prefix + names.slice(0, -1).join(' & ') + ' & ~' + names.at(-1) + '; endmodule';
        const reference = prefix + names.join(' & ') + '; endmodule';
        const { ir, contract } = importVerilog(source, 'gates');
        const { page, download } = await openFault(t, { ir, contract, reference });
        assert.match(
          await page.textContent('#hdlProofStatus'),
          /未完成，CHECK_FAILED，回读发现差异/,
        );
        assert.ok(
          (await page.textContent('#hdlChecks')).includes(names.at(-1) + ' 为 0，其余为 1'),
        );
        assert.ok(await page.isHidden('#hdlProofDownload'));
        const receipt = await download('#hdlReceipt');
        assert.deepEqual(receipt.coneCounterexample, {
          output: 'Y',
          inputs: Object.fromEntries(names.map((name) => [name, Number(name !== names.at(-1))])),
          actual: 1,
          reference: 0,
        });
        await page.click('#hdlClear');
        assert.equal(await page.textContent('#hdlDifferences'), '');
        assert.equal(await page.textContent('#hdlChecks'), '');
        assert.ok(await page.isHidden('#hdlReceipt'));
      },
    );

  test(
    'a costly leading output leaves diagnostic budget for the wrong pin that follows',
    { timeout: 540000 },
    async (t) => {
      const names = Array.from({ length: 18 }, (_, i) => 'X' + i);
      const source =
        'module m(input ' +
        names +
        ', output Y,Z); assign Y=' +
        names.slice(2).join(' ^ ') +
        '; assign Z=X0 & X1; endmodule';
      const reference = source.replace(' & X1', ' & X2');
      const { ir, contract } = importVerilog(source, 'gates');
      const { page, download } = await openFault(t, { ir, contract, reference });
      assert.match(await page.textContent('#hdlProofStatus'), /仅证明部分输出，回读发现差异/);
      const proof = await download('#hdlProofDownload');
      assert.equal(proof.hashes['ConePrepared.lean'], undefined);
      assert.deepEqual(
        proof.outputs.map(({ name, status }) => [name, status]),
        [
          ['Y', 'PROVED'],
          ['Z', 'UNKNOWN'],
        ],
      );
      const receipt = await download('#hdlReceipt');
      assert.deepEqual(receipt.coneCounterexample, {
        output: 'Z',
        inputs: Object.fromEntries(names.map((name, i) => [name, Number(i === 0 || i === 2)])),
        actual: 0,
        reference: 1,
      });
    },
  );
}

function checked(files, physical, plan, method) {
  const values = {
    ...files,
    'cones.json': JSON.stringify(plan.filter((p) => !p.reason)),
  };
  if (physical) values['physical.json'] = JSON.stringify(physical);
  const skipped = plan.filter((p) => ['CHECK_FAILED', 'LIMIT', 'RETRY_LIMIT'].includes(p.reason));
  if (skipped.length) values['skipped.json'] = JSON.stringify(skipped);
  const expected = {
    ...hashes,
    ...Object.fromEntries(Object.entries(values).map(([file, value]) => [file, hash(value)])),
  };

  const modules = method ? ['ConeSplit', 'ConeCircuit', 'ConeAudit'] : [];
  if (method === 'literals' || method === 'parity') modules.push('ConeLiterals');
  if (method === 'parity') modules.push('ConeParity');
  for (const mod of modules) {
    const dir = mod === 'ConeSplit' ? 'split' : mod === 'ConeLiterals' ? 'literals' : method;
    const file = mod + '.lean';
    expected[file] = hash(
      readFileSync(new URL('../../formal/lean/scaled/' + dir + '/' + file, import.meta.url)),
    );
  }
  const goals = baseline.goals.slice(0, -4);
  if (method) goals.push('ConeSplit.localEq');
  if (method === 'split') goals.push('ConeSplit.observations', 'ConeSplit.verified');
  if (method === 'literals' || method === 'parity')
    goals.push('Literals.characterizes', 'Literals.matched', 'Literals.localEq');
  if (method === 'literals') goals.push('Literals.observations', 'Literals.verified');
  if (method === 'parity')
    goals.push(
      'Parity.collected',
      'Parity.matched',
      'Parity.localEq',
      'Parity.observations',
      'Parity.verified',
    );
  if (physical) goals.push(...baseline.goals.slice(-4, -1));
  else {
    delete expected['physical.json'];
    for (const mod of ['Encoded', 'PinLogic', 'ConeLookup', 'ConeBoard', 'ConePins'])
      delete expected[mod + '.lean'];
  }
  const complete = plan.every((p) => !p.reason);
  if (complete) goals.push('ConeCircuit.complete');
  return {
    format: 'hdl-cones/1',
    lean: '4.8.0',
    goals,
    ...(physical && { physical }),
    axioms: [],
    hashes: expected,
    candidate: JSON.parse(files['candidate.json']),
    source: files['actual.v'],
    reference: files['reference.v'],
    outputs: plan.map((p) => ({ ...p, status: p.reason ? 'UNKNOWN' : 'PROVED' })),
    complete,
  };
}

function structure(diagram) {
  const depth = new Map();
  const fanout = new Map();
  for (const { id, args } of topologicalNodes(diagram)) {
    depth.set(id, 1 + Math.max(...args.map((arg) => depth.get(arg) ?? 0)));
    for (const arg of args) if (depth.has(arg)) fanout.set(arg, (fanout.get(arg) ?? 0) + 1);
  }
  return {
    depth: Math.max(...depth.values()),
    shared: [...fanout.values()].filter((n) => n > 1).length,
  };
}

for (const name of examples.filter((n) => !wideExamples.includes(n))) {
  test(
    name + ' binds its independent specification, output coverage and isolated faults',
    async () => {
      const { files, physical, wrongSpec, rewired, wrongOutput } = await specimen(name);
      const proof = JSON.parse(text(name + '.spec.proof.json'));
      const graph = JSON.parse(files['candidate.json']);
      const plan = planCones(files);
      const arb = {
        arbiter: {
          width: 36,
          gates: 96,
          reference: 320,
          depth: 10,
          shared: 28,
          high: ['E3', 'R24', 'R31'],
        },
        arbiter15: {
          width: 32,
          gates: 90,
          reference: 510,
          depth: 17,
          shared: 28,
          high: ['E1', 'R15', 'R29'],
        },
        arbiter16: {
          width: 34,
          gates: 96,
          reference: 576,
          depth: 18,
          shared: 30,
          high: ['E1', 'R16', 'R31'],
        },
      }[name];
      const width = arb?.width ?? Number(name.slice(-2));
      const complete = name !== 'arbiter16';
      assert.equal(plan.length, width);
      // The original archive used the 16-input rule without a cut.
      if (!complete)
        for (const row of plan) if (row.support.length === 17) row.reason = 'SUPPORT_LIMIT';
      const omitted = plan.filter((p) => p.reason);
      assert.deepEqual(
        omitted.map((p) => p.name),
        complete ? [] : ['G15', 'G31', 'I0', 'I1'],
      );
      assert.ok(omitted.every((p) => p.reason === 'SUPPORT_LIMIT' && p.support.length === 17));
      assert.equal(graph.actual.logic.nodes.length, arb?.gates ?? width);
      assert.equal(graph.reference.logic.nodes.length, arb?.reference ?? width * 5);
      assert.equal(files['reference.v'].includes('^'), false);
      assert.deepEqual(proof, checked(files, physical, plan));
      if (arb) {
        assert.deepEqual(structure(graph.diagram), { depth: arb.depth, shared: arb.shared });
        assert.equal(Math.max(...plan.map((c) => c.support.length)), arb.depth - 1);
        assert.ok(Buffer.byteLength(files['actual.v']) < 6 * 1024);
        assert.ok(Buffer.byteLength(files['reference.v']) < 6 * 1024);
      } else {
        const old = JSON.parse(text(name + '.proof.json'));
        assert.deepEqual(physical, old.physical);
        assert.equal(proof.source, old.source);
        assert.deepEqual(proof.outputs, old.outputs);
        assert.notEqual(proof.reference, old.reference);
      }
      const faulty = JSON.parse(wrongSpec['candidate.json']).reference.logic;
      const inputs = graph.diagram.ports.filter((p) => p.direction === 'input').map((p) => p.name);
      for (const [logic, high, bit] of [
        [faulty, arb?.high ?? ['X' + (width - 1)], wrongOutput],
        [rewired.diagram, arb ? ['E0', 'R0'] : ['X0'], arb ? 'G0' : 'Y0'],
      ]) {
        const bits = Object.fromEntries(inputs.map((id) => [id, Number(high.includes(id))]));
        const expected = evaluateLogic(graph.reference.logic, bits);
        assert.deepEqual(evaluateLogic(graph.actual.logic, bits), expected);
        assert.deepEqual(evaluateLogic(graph.diagram, bits), expected);
        assert.deepEqual(evaluateLogic(logic, bits), { ...expected, [bit]: 1 - expected[bit] });
      }
      for (const change of [
        (p) => delete p.hashes['ConePrepared.lean'],
        (p) => delete p.hashes['ConeActual.lean'],
        (p) => (p.hashes['ConeCircuit.lean'] = baseline.hashes['ConeCircuit.lean']),
        (p) => (p.hashes['ConePrune.lean'] = baseline.hashes['ConeTheory.lean']),
        (p) => (p.reference = wrongSpec['reference.v']),
        (p) => (p.physical = rewired.physical),
        (p) => p.outputs.at(-1).support.pop(),
      ]) {
        const stale = structuredClone(proof);
        change(stale);
        await assert.rejects(
          replayCones(stale, { outputs: [plan[0].name], lean: 'must-not-run' }),
          /binding/,
        );
      }
    },
  );
}

test('a single cut covers both values of each enable and preserves the original input binding', async () => {
  const { files, physical } = await specimen('arbiter16');
  const previous = JSON.parse(text('arbiter16.spec.proof.json'));
  const proof = JSON.parse(text(verifiedFile('arbiter16')));
  const plan = planCones(files);
  assert.deepEqual(
    plan.filter((p) => p.reason),
    [],
  );
  assert.deepEqual(
    plan.filter((p) => p.support.length === 17).map((p) => [p.name, p.support[0]]),
    [
      ['G15', 'E0'],
      ['G31', 'E1'],
      ['I0', 'E0'],
      ['I1', 'E1'],
    ],
  );
  assert.deepEqual(proof, checked(files, physical, plan, 'split'));
  for (const mutate of [
    (p) => delete p.hashes['ConeSplit.lean'],
    (p) => (p.hashes['ConeAudit.lean'] = previous.hashes['ConeAudit.lean']),
    (p) => (p.hashes['ConeCircuit.lean'] = previous.hashes['ConeCircuit.lean']),
    (p) => (p.hashes['ConeSplit.lean'] = p.hashes['ConeTheory.lean']),
    (p) => p.goals.splice(p.goals.indexOf('ConeSplit.verified'), 1),
    (p) => p.outputs.at(-1).support.reverse(),
    (p) => (p.outputs.at(-1).support[0] = 'E0'),
    (p) => (p.outputs = previous.outputs),
    (p) => (p.hashes = previous.hashes),
  ]) {
    const stale = structuredClone(proof);
    mutate(stale);
    await assert.rejects(replayCones(stale, { outputs: ['G0'], lean: 'must-not-run' }), /binding/);
  }
  for (const enabled of [false, true]) {
    const fault = idleFault(files, enabled);
    const { reference } = JSON.parse(fault['candidate.json']);
    assert.deepEqual(planCones(fault), plan);
    const omitted = structuredClone(plan);
    omitted.find((p) => p.name === 'I1').reason = 'CHECK_FAILED';
    const mode = enabled ? 'enabled' : 'disabled';
    assert.deepEqual(
      JSON.parse(text('arbiter16.' + mode + '.proof.json')),
      checked(fault, physical, omitted, 'split'),
    );
    const inputPorts = proof.candidate.diagram.ports.filter((p) => p.direction === 'input');
    for (const e of [0, 1]) {
      const inputs = Object.fromEntries(
        inputPorts.map(({ name }) => [name, name === 'E1' ? e : Number(enabled && name === 'R31')]),
      );
      const correct = evaluateLogic(proof.candidate.actual.logic, inputs);
      assert.deepEqual(evaluateLogic(proof.candidate.reference.logic, inputs), correct);
      assert.deepEqual(
        evaluateLogic(reference.logic, inputs),
        e === Number(enabled) ? { ...correct, I1: 1 - correct.I1 } : correct,
      );
    }
  }
});

for (const name of wideExamples) {
  test(name + ' checks all inputs against the independent reference and actual pins', async () => {
    const { files, physical, wrongSpec, rewired, wrongOutput } = await specimen(name);
    const arb = name === 'arbiter32';
    const parity = parityExamples.includes(name);
    const enabled = name === 'enable96';
    const plan = planCones(files);
    const proof = JSON.parse(text(verifiedFile(name)));
    const graph = JSON.parse(files['candidate.json']);
    const inputs = graph.diagram.ports.filter((p) => p.direction === 'input');
    assert.equal(inputs.length, arb ? 33 : 96);
    assert.equal(graph.diagram.nodes.length, 96);
    assert.deepEqual(structure(graph.diagram), { depth: arb ? 34 : 96, shared: arb ? 31 : 0 });
    assert.equal(graph.reference.logic.nodes.length, arb ? 464 : enabled ? 284 : parity ? 97 : 193);
    assert.equal(plan.length, arb ? 33 : 2);
    assert.equal(plan.filter((p) => p.support.length > 17).length, arb ? 17 : 2);
    assert.equal(plan.find((p) => p.name === wrongOutput).support.length, inputs.length);
    assert.ok(plan.every((p) => !p.reason));
    assert.deepEqual(proof, checked(files, physical, plan, parity ? 'parity' : 'literals'));
    assert.deepEqual(planCones(wrongSpec), plan);

    const faulty = JSON.parse(wrongSpec['candidate.json']).reference.logic;
    for (const [logic, high, bit] of [
      [faulty, arb ? ['E0', 'R0', 'R31'] : enabled ? ['X94'] : ['X95'], wrongOutput],
      [rewired.diagram, arb ? ['E0', 'R0'] : ['X95'], arb ? 'G0' : wrongOutput],
    ]) {
      const bits = Object.fromEntries(
        inputs.map(({ name }) => [name, Number(high.includes(name))]),
      );
      const expected = evaluateLogic(graph.reference.logic, bits);
      assert.deepEqual(evaluateLogic(graph.actual.logic, bits), expected);
      assert.deepEqual(evaluateLogic(graph.diagram, bits), expected);
      assert.deepEqual(evaluateLogic(logic, bits), { ...expected, [bit]: 1 - expected[bit] });
    }
    for (const change of [
      ...(parity
        ? [
            (p) => delete p.hashes['ConeParity.lean'],
            (p) => p.goals.splice(p.goals.indexOf('Parity.matched'), 1),
          ]
        : []),
      (p) => delete p.hashes['ConeLiterals.lean'],
      (p) => delete p.hashes['ConeSplit.lean'],
      (p) => (p.hashes['ConeLiterals.lean'] = p.hashes['ConeSplit.lean']),
      (p) => (p.hashes['ConeCircuit.lean'] = hashes['ConeCircuit.lean']),
      (p) => p.goals.splice(p.goals.indexOf('Literals.matched'), 1),
      (p) => p.outputs.find((q) => q.name === wrongOutput).support.pop(),
      (p) => (p.reference = wrongSpec['reference.v']),
      (p) => (p.physical = rewired.physical),
    ]) {
      const stale = structuredClone(proof);
      change(stale);
      await assert.rejects(
        replayCones(stale, { outputs: [plan[0].name], lean: 'must-not-run' }),
        /binding/,
      );
    }
  });
}

test('the 256-input scalar proof covers all active levels without claiming a physical diagram', () => {
  const files = candidate(text('fanin256.v'), undefined, text('fanin256.spec.v'));
  const bytes = candidate(text('fanin256.v'), undefined, text('fanin256.bytecheck.v'));
  const wrong = candidate(
    text('fanin256.v'),
    undefined,
    bytes['reference.v'].replace('D248 |', '~D248 |'),
  );
  const proof = JSON.parse(text('fanin256.spec.proof.json'));
  const plan = planCones(files);
  const names = Array.from({ length: 256 }, (_, i) => 'D' + i);
  assert.deepEqual(plan, [{ name: 'Y', support: names.toSorted() }]);
  assert.deepEqual(planCones(bytes), plan);
  assert.deepEqual(planCones(wrong), plan);
  assert.deepEqual(proof, checked(files, undefined, plan, 'literals'));
  assert.deepEqual(
    JSON.parse(text('fanin256.bytecheck.proof.json')),
    checked(bytes, undefined, plan, 'literals'),
  );
  assert.ok(Buffer.byteLength(proof.source) + Buffer.byteLength(proof.reference) < 6 * 1024);
  const { actual, reference } = proof.candidate;
  const grouped = JSON.parse(bytes['candidate.json']).reference.logic;
  const changed = JSON.parse(wrong['candidate.json']).reference.logic;
  assert.equal(grouped.nodes.length, 255);
  for (const { logic } of [actual, reference]) {
    assert.equal(logic.nodes.length, 287);
    assert.deepEqual(structure(logic), { depth: 9, shared: 0 });
  }
  // D0 is the least significant bit. Only 0xfe in every byte activates Y.
  const active = BigInt('0x' + 'fe'.repeat(32));
  const flipped = names.map((_, i) => active ^ (1n << BigInt(i)));
  for (const x of [0n, (1n << 256n) - 1n, active, ...flipped]) {
    const inputs = Object.fromEntries(names.map((id, i) => [id, Number((x >> BigInt(i)) & 1n)]));
    assert.equal(evaluateLogic(actual.logic, inputs).Y, Number(x === active));
    assert.equal(evaluateLogic(reference.logic, inputs).Y, Number(x === active));
    assert.equal(evaluateLogic(grouped, inputs).Y, Number(x === active));
    assert.equal(evaluateLogic(changed, inputs).Y, Number(x === flipped[248]));
  }
});

test('a fresh 24-bit certificate extends the old partial claim without replacing it', () => {
  const files = candidate(text('neighbors.v'), undefined, text('reverse.v'));
  const limited = JSON.parse(text('partial.proof.json'));
  const complete = JSON.parse(text('reverse.proof.json'));
  assert.deepEqual(complete, checked(files, undefined, planCones(files), 'parity'));
  for (const key of ['source', 'reference', 'candidate'])
    assert.deepEqual(complete[key], limited[key]);
  assert.equal(limited.outputs.at(-1).reason, 'SUPPORT_LIMIT');
  assert.deepEqual(complete.outputs.slice(0, -1), limited.outputs.slice(0, -1));
  assert.equal(complete.outputs.at(-1).status, 'PROVED');
});

test('the 256-input parity proof cancels duplicate names across reordered columns', async () => {
  const files = candidate(text('parity256.v'), undefined, text('parity256.spec.v'));
  const plan = planCones(files);
  const names = Array.from({ length: 256 }, (_, i) => 'D' + i);
  assert.deepEqual(plan, [{ name: 'Y', support: names.toSorted() }]);
  const proof = JSON.parse(text('parity256.spec.proof.json'));
  assert.deepEqual(proof, checked(files, undefined, plan, 'parity'));
  const { actual, reference } = proof.candidate;
  assert.equal(actual.logic.nodes.length, 255);
  assert.equal(reference.logic.nodes.length, 257);
  const wrong = candidate(
    proof.source,
    undefined,
    proof.reference.replace(' ^ D127 ^ D127;', ' ^ D127;'),
  );
  assert.deepEqual(planCones(wrong), plan);
  const changed = JSON.parse(wrong['candidate.json']).reference.logic;
  for (const key of ['D0', 'D127', 'D255']) {
    const bits = Object.fromEntries(names.map((name) => [name, Number(name === key)]));
    assert.equal(evaluateLogic(actual.logic, bits).Y, 1);
    assert.equal(evaluateLogic(reference.logic, bits).Y, 1);
    assert.equal(evaluateLogic(changed, bits).Y, Number(key !== 'D127'));
  }
  if (process.env.SCHEMATIC_TEST_PROOF === '1') {
    const failure = await proveCones(wrong, { lean: process.env.SCHEMATIC_LEAN });
    assert.equal(failure.status, 'UNKNOWN');
    assert.equal(failure.reason, 'CHECK_FAILED');
    assert.equal(failure.certificate, undefined);
    assert.deepEqual(failure.counterexample, {
      output: 'Y',
      inputs: Object.fromEntries(names.map((key) => [key, Number(key === 'D127')])),
      actual: 1,
      reference: 0,
    });
  }
});

test('a long signed comparison must reduce to a single conjunction or disjunction', async () => {
  const names = Array.from({ length: 18 }, (_, i) => 'X' + i);
  const source = (rhs) => 'module m(input ' + names + ',output Y);assign Y=' + rhs + ';endmodule';
  const all = names.join('&');
  const any = names.join('|');
  const neg = names.toReversed().map((n) => '~' + n);
  const reason = (a, b) => planCones(candidate(source(a), undefined, source(b)))[0].reason;
  assert.equal(reason(all, '~(' + neg.join('|') + ')'), undefined);
  assert.equal(reason(any, '~(' + neg.join('&') + ')'), undefined);
  for (const [op, separator] of [
    ['nand', '&'],
    ['nor', '|'],
  ]) {
    const prefix = names.slice(0, -1).join(separator);
    const gates =
      'module m(input ' + names + ',output Y);wire P=' + prefix + ';' + op + ' (Y,P,X17);endmodule';
    const spec = source('~(' + names.toReversed().join(separator) + ')');
    const files = candidate(gates, undefined, spec);
    assert.equal(planCones(files)[0].reason, undefined);
    const { diagram } = JSON.parse(files['candidate.json']);
    diagram.nodes[0].args.reverse();
    assert.equal(planCones(candidate(gates, diagram, spec))[0].reason, 'SUPPORT_LIMIT');
  }
  assert.equal(reason(all, any), 'SUPPORT_LIMIT');
  assert.equal(reason(all, '(' + all + ')|X0'), 'SUPPORT_LIMIT');
  assert.equal(reason(all, '(' + all + ')^X0'), 'SUPPORT_LIMIT');
  const repeated = Array.from(
    { length: 16 },
    (_, i) => 'wire N' + (i + 1) + '=N' + i + '&N' + i + ';',
  );
  const expanded = source('N16').replace(
    'assign',
    'wire N0=' + all + ';' + repeated.join('') + 'assign',
  );
  const addOutput = (s) =>
    s.replace('output Y', 'output Y,Z').replace('endmodule', 'assign Z=X0;endmodule');
  const files = candidate(addOutput(expanded), undefined, addOutput(source(all)));
  const [limited, simple] = planCones(files);
  assert.equal(limited.reason, 'PLAN_LIMIT');
  assert.deepEqual(simple, { name: 'Z', support: ['X0'] });
  if (process.env.SCHEMATIC_TEST_PROOF === '1') {
    const options = { lean: process.env.SCHEMATIC_LEAN };
    const result = await proveCones(files, options);
    assert.equal(result.status, 'PARTIAL');
    assert.deepEqual(result.certificate.outputs, [
      { ...limited, status: 'UNKNOWN' },
      { ...simple, status: 'PROVED' },
    ]);
    assert.deepEqual(await replayCones(result.certificate, options), result);
  }
});

test('partial replay charges failed parity probes to the same output budget', async () => {
  const names = Array.from({ length: 18 }, (_, i) => 'X' + i);
  const xor = names.join('^'),
    and = names.join('&');
  function chain(prefix, op, depth) {
    let wires = 'wire ' + prefix + '0=' + names.join(op) + ';';
    for (let i = 0; i < depth; i++) {
      const prev = prefix + i;
      wires += 'wire ' + prefix + (i + 1) + '=' + prev + op + prev + ';';
    }
    return wires;
  }
  for (const mixed of [false, true]) {
    const head = 'module m(input ' + names + ',output Y,' + (mixed ? 'Z,' : '') + 'W);';
    const tail = 'assign W=X0;endmodule';
    const actual = mixed
      ? chain('N', '^', 14) + chain('M', '&', 13) + 'assign Y=(X0&X1)^N14;assign Z=M13;'
      : chain('N', '^', 16) + 'assign Y=N16;';
    const ref = 'assign Y=' + xor + ';' + (mixed ? 'assign Z=' + and + ';' : '');
    const files = candidate(head + actual + tail, undefined, head + ref + tail);
    const plan = planCones(files);
    assert.deepEqual(
      plan.map(({ name, reason }) => [name, reason]),
      [
        ...(mixed ? [['Y', 'SUPPORT_LIMIT']] : []),
        [mixed ? 'Z' : 'Y', 'PLAN_LIMIT'],
        ['W', undefined],
      ],
    );
    if (process.env.SCHEMATIC_TEST_PROOF !== '1') continue;
    const options = { lean: process.env.SCHEMATIC_LEAN };
    const result = await proveCones(files, options);
    assert.equal(result.status, 'PARTIAL');
    assert.ok(result.certificate.hashes['ConeParity.lean']);
    assert.deepEqual(
      result.certificate.outputs.map(({ name, reason }) => [name, reason]),
      plan.map(({ name, reason }) => [name, reason]),
    );
    assert.deepEqual(await replayCones(result.certificate, options), result);
  }
});

test('only independent 17-input comparisons can split and the total branch budget is finite', () => {
  function make(n, count = 1) {
    const inputs = Array.from({ length: n }, (_, i) => 'A' + i);
    const outputs = Array.from({ length: count }, (_, i) => 'Y' + i);
    const source = (args) =>
      'module m(input ' +
      inputs +
      ', output ' +
      outputs +
      '); wire z = ' +
      args.join(' ^ ') +
      '; ' +
      outputs.map((o) => 'assign ' + o + '=z;').join(' ') +
      ' endmodule';
    return candidate(source(inputs), undefined, source(inputs.toReversed()));
  }
  const data = make(17, 8);
  const plan = planCones(data);
  assert.equal(plan.length, 8);
  assert.ok(plan.slice(0, 7).every((p) => p.support.length === 17 && !p.reason));
  assert.equal(plan.at(-1).reason, 'PLAN_LIMIT');
  assert.equal(planCones(data, ['Y7'])[0].reason, undefined);
  assert.equal(planCones(make(18))[0].reason, undefined); // Reordered XOR uses parity.
  const { diagram } = JSON.parse(data['candidate.json']);
  diagram.nodes[0].args.reverse();
  for (const spec of [undefined, data['reference.v']])
    assert.equal(planCones(candidate(data['actual.v'], diagram, spec))[0].reason, 'SUPPORT_LIMIT');
  const structural = candidate(data['actual.v'], undefined, data['actual.v']);
  assert.ok(planCones(structural).every((p) => !p.reason));
});

test('the fault and timeout receipts bind different positive subsets and failure histories', async () => {
  for (const [name, mode, index, outputs, method] of [
    ['pinch96', 'fault', 95, 96],
    ['pinch96', 'timeout', 81, 96],
    ['arbiter', 'fault', 25, 36],
    ['busy96', 'fault', 1, 2, 'literals'],
    ['parity96', 'fault', 0, 2, 'parity'],
    ['enable96', 'fault', 0, 2, 'parity'],
    ['arbiter32', 'fault', 25, 33, 'literals'],
  ]) {
    const { physical, wrongSpec, files, wrongOutput } = await specimen(name);
    const input = mode === 'fault' ? wrongSpec : files;
    const proof = JSON.parse(text(name + '.' + mode + '.proof.json'));
    const plan = planCones(input);
    assert.equal(plan.length, outputs);
    if (mode === 'fault') {
      assert.equal(plan[index].name, wrongOutput);
      plan[index].reason = 'CHECK_FAILED';
    } else {
      assert.equal(plan[index].name, 'Y82');
      plan[index].reason = 'LIMIT';
      for (const row of plan.slice(index + 1)) row.reason = 'RETRY_LIMIT';
    }
    assert.deepEqual(proof, checked(input, physical, plan, method));
    proof.outputs[index].status = 'PROVED';
    await assert.rejects(
      replayCones(proof, { outputs: [plan[0].name], lean: 'must-not-run' }),
      /binding/,
    );
  }
});

test('an output hint changes only split order, never which conclusions receive credit', async () => {
  const names = Array.from({ length: 96 }, (_, i) => 'Y' + i);
  for (const hint of ['Y95', 'Y0', 'unknown']) {
    const plan = names.map((name) => ({ name }));
    const attempts = [];
    const chosen = await checkBatches(
      plan,
      async (items) => {
        attempts.push(items.map((p) => p.name));
        if (attempts.at(-1).includes('Y95')) throw Error('bad high bit');
      },
      undefined,
      undefined,
      () => hint,
    );
    assert.deepEqual(
      chosen.map((p) => p.name),
      names.slice(0, -1),
    );
    assert.deepEqual(attempts.at(-1), names.slice(0, -1));
    assert.equal(plan.at(-1).reason, 'CHECK_FAILED');
    if (hint === 'Y95') assert.equal(attempts.length, 2);
  }
});

test('the additional Lean JSON theorem binds the physical proofs and their exact checkers', () => {
  const expected = {};
  for (const name of ['ConeText', 'ConeRefText', 'ConeExportText', 'ConeJoint']) {
    const file = name + '.lean';
    expected[file] = hash(
      readFileSync(new URL('../../formal/lean/scaled/wide/' + file, import.meta.url)),
    );
  }
  const cases = ['pinch96', 'arbiter16', 'busy96', ...parityExamples];
  const receipts = Object.fromEntries(
    cases.map(verifiedFile).map((file) => [file, hash(text(file))]),
  );
  assert.deepEqual(JSON.parse(text('joint-text.json')), {
    lean: '4.8.0',
    goals: ['same', 'step', 'canonical', 'joint', 'binding'].map((s) => 'ConeText.' + s),
    axioms: [],
    hashes: expected,
    receipts,
    rejected: cases.map((name) => name + ': trailing space in candidate.json'),
  });
});
