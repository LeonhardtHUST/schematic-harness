import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { compareLogic } from '../../packages/equivalence/index.js';
import { buildSchematic } from '../../packages/hdl/import.js';
import { readVerilog } from '../../packages/hdl/read-verilog.js';
import { eliminateCommonExpressions } from '../../packages/logic/cse.js';
import { evaluateLogic } from '../../packages/logic/index.js';
import { checkPackage } from '../../packages/logic-devices/index.js';
import { createOperations } from '../../packages/protocol/operations.js';

const source = `module taps(input A,B,output U1_A,F,G1,NC1);
  and (F,A,B);
  assign G1 = F;
  assign NC1 = G1;
  assign U1_A = F;
endmodule`;
const { operate } = createOperations({});
async function emit({ ir, contract }, style, reference) {
  const result = await operate({
    action: 'verilog',
    ir,
    options: { contract, style, verify: { reference } },
  });
  assert.ok(result.ok, result.error?.message);
  return result.data;
}

for (const mode of ['gates', 'packages']) {
  test(`${mode}: alias ports survive import, both export styles, readback and physical diagnostics`, async () => {
    const imported = await operate({ action: 'import_verilog', options: { mode, source } });
    assert.ok(imported.ok, imported.error?.message);
    const { ir, contract, status } = imported.data;
    assert.equal(status, 'PASS');
    assert.deepEqual(contract.outputAliases, { G1: 'F', NC1: 'F', U1_A: 'F' });
    for (const alias of Object.keys(contract.outputAliases))
      assert.ok(!Object.hasOwn(ir.nets, alias));
    const component = mode === 'gates' ? 'G2' : 'U1';
    const driver = mode === 'gates' ? 'G2' : 'U1.A';
    const pin = mode === 'gates' ? 'Y' : '3';
    assert.equal(ir.components.length, 1);
    assert.equal(ir.components[0].terminals[pin], 'F');
    for (const style of ['assign', 'structural']) {
      const out = await emit(imported.data, style, source);
      assert.deepEqual(out.verification.comparison, { status: 'PASS', checked: 4 });
      assert.deepEqual(out.verification.readback, out.verification.comparison);
      const lines = out.source.split('\n');
      const read = readVerilog(out.source).logic;
      assert.equal(read.nodes.length, 1);
      assert.equal(compareLogic(readVerilog(source).logic, read).status, 'PASS');
      for (const port of contract.outputs)
        assert.equal(
          lines[out.ports[port].driverLine - 1].trim(),
          'assign ' + port + ' = ' + out.nodes[driver].name + ';',
        );
      const wrong = await emit(imported.data, style, source.replace('U1_A = F', 'U1_A = B'));
      assert.equal(wrong.verification.comparison.status, 'FAIL');
      const [hit] = wrong.verification.locations;
      assert.deepEqual(wrong.verification.comparison.counterexample.differentOutputs, ['U1_A']);
      assert.deepEqual(
        [hit.output, hit.net, hit.component, hit.pins.Y, hit.driver],
        ['U1_A', 'F', component, pin, driver],
      );
      assert.equal(hit.outputLine, out.ports.U1_A.driverLine);
      assert.equal(hit.driverLine, out.nodes[driver].line);
      assert.equal(hit.reference.line, 5);
    }
    const ref = await emit(imported.data, 'structural', source);
    const altered = await emit(
      imported.data,
      'structural',
      ref.source.replace(', A, B);', ', A, A);'),
    );
    assert.deepEqual(
      altered.verification.locations.map((loc) => loc.output),
      contract.outputs,
    );
    assert.deepEqual(altered.verification.changedInput.pin, mode === 'gates' ? 'B' : '2');
    const broken = structuredClone(contract);
    delete broken.outputAliases;
    assert.equal(
      (await operate({ action: 'verilog', ir, options: { style: 'assign', contract: broken } })).ok,
      false,
    );
  });

  test(`${mode}: common-expression elimination can feed the physical mapper`, () => {
    const { logic } = readVerilog(
      'module t(input a,b,output p,q); assign p=a&b; assign q=b&a; endmodule',
    );
    const { target } = eliminateCommonExpressions(logic);
    const mapped = buildSchematic({ logic: target }, mode);
    assert.deepEqual(mapped.contract.outputAliases, { q: 'p' });
    assert.equal(
      compareLogic(logic, checkPackage(mapped.ir, mapped.contract).logic).status,
      'PASS',
    );
  });
}

test('a physical adder can expose a second carry port only on its driven net', async () => {
  const load = (path) =>
    JSON.parse(readFileSync(new URL('../../docs/evidence/' + path, import.meta.url), 'utf8'));
  const ir = load('multistage/adder/input.ir.json');
  const original = load('hdl/adder/interface.json');
  const contract = {
    ...original,
    outputs: ['SUM', 'COUT', 'CARRY'],
    outputAliases: { CARRY: 'COUT' },
  };
  const { logic, origins } = checkPackage(ir, contract);
  assert.equal(logic.ports.at(-1).source, 'U3.A');
  assert.equal(origins['U3.A'].pins.Y, '3');
  for (let i = 0; i < 8; i++) {
    const A = i >> 2,
      B = (i >> 1) & 1,
      CIN = i & 1;
    const total = A + B + CIN;
    assert.deepEqual(evaluateLogic(logic, { A, B, CIN }), {
      SUM: total & 1,
      COUT: total >> 1,
      CARRY: total >> 1,
    });
  }
  const ref = (await emit({ ir, contract }, 'assign')).source;
  const remapped = await emit(
    { ir, contract: { ...contract, outputAliases: { CARRY: 'SUM' } } },
    'assign',
    ref,
  );
  assert.equal(remapped.verification.comparison.status, 'FAIL');
  assert.deepEqual(remapped.verification.comparison.counterexample.differentOutputs, ['CARRY']);
  const unplugged = structuredClone(ir);
  delete unplugged.components.find((c) => c.id === 'U3').terminals['3'];
  assert.throws(() => checkPackage(unplugged, contract));
});
