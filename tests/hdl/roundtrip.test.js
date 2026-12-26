import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { compareLogic } from '../../packages/equivalence/index.js';
import { emitVerilog } from '../../packages/hdl/index.js';
import { runERC } from '../../packages/core/erc.js';
import { prepare } from '../../packages/editor/model.js';
import { snapshot } from '../../packages/editor/draw.js';
import { checkPackage } from '../../packages/logic-devices/index.js';
import { evaluateLogic } from '../../packages/logic/index.js';
import { renderSchematic } from '../../packages/render/index.js';
import { measure } from '../../scripts/measure-routing.mjs';

const fixture = fileURLToPath(new URL('../../docs/evidence/hdl/adder/', import.meta.url));
const read = (file) => JSON.parse(readFileSync(file));
test('frozen Yosys output rebuilds the archived editable project with identical logic and connected layout', async (t) => {
  const parent = mkdtempSync(join(tmpdir(), 'hdl-import-'));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const out = join(parent, 'out');
  const file = join(fixture, 'assign.yosys.json');
  assert.equal(
    createHash('sha256').update(readFileSync(file)).digest('hex'),
    '865990941c54ad23387396d97dad5ad457dc9aa5474d89154b33ea2f4d5e9283',
  );
  execFileSync(process.execPath, [
    fileURLToPath(new URL('../../scripts/hdl-import.mjs', import.meta.url)),
    file,
    out,
  ]);
  const project = read(join(out, 'rebuilt.schematic.json'));
  assert.deepEqual(project, read(join(fixture, 'rebuilt.schematic.json')));
  assert.deepEqual(prepare(project), project);
  const { ir } = project;
  const contract = read(join(out, 'interface.json'));
  const { logic } = checkPackage(ir, contract);
  const original = checkPackage(
    read(join(fixture, '../../multistage/adder/input.ir.json')),
    read(join(fixture, 'interface.json')),
  ).logic;
  const netlist = read(join(out, 'logic.json'));
  for (const candidate of [netlist, logic])
    assert.deepEqual(compareLogic(original, candidate), { status: 'PASS', checked: 8 });
  for (const style of ['assign', 'structural'])
    assert.equal(
      emitVerilog(logic, { style }).source,
      readFileSync(join(fixture, style + '.v'), 'utf8'),
    );
  const carry = logic.nodes.find((node) => node.id === 'U3.A');
  const bad = structuredClone(logic);
  bad.nodes.find((node) => node.id === carry.id).args[1] = carry.args[0];
  const result = compareLogic(netlist, bad);
  assert.equal(result.status, 'FAIL');
  assert.deepEqual(result.counterexample.inputs, { A: 0, B: 1, CIN: 1 });
  assert.deepEqual(result.counterexample.differentOutputs, ['COUT']);
  assert.equal(runERC(ir).valid, true);
  for (let n = 0; n < 8; n++) {
    const A = n >> 2,
      B = (n >> 1) & 1,
      CIN = n & 1;
    const expected = A + B + CIN;
    assert.deepEqual(evaluateLogic(logic, { A, B, CIN }), {
      SUM: expected % 2,
      COUT: Math.floor(expected / 2),
    });
  }
  const report = await measure('.', ir);
  assert.equal(report.wires, 38);
  assert.equal(report.length, report.uniqueLength);
  for (const key of ['overlaps', 'contacts', 'penetrations', 'ownPenetrations', 'crossings'])
    assert.equal(report[key], 0);
  for (const backend of ['svg', 'circuitikz', 'schemdraw']) {
    const r = renderSchematic(ir, { backend });
    assert.equal(r.svg, snapshot(project));
    if (backend !== 'svg') assert.ok(r.source.length);
  }
});
