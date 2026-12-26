import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { lowerXor } from '../../packages/logic/lower-xor.js';
import { compareLogic } from '../../packages/equivalence/index.js';
import { readVerilog } from '../../packages/hdl/read-verilog.js';
import { checkPackage } from '../../packages/logic-devices/index.js';

test('XOR lowering preserves shared outputs, names and order independently of declaration order', () => {
  const graph = readVerilog(`module t(input x_nand1, b, output x_nand2, z);
    wire x, x_nand3;
    xor(x, x_nand1, b);
    assign x_nand2 = x;
    assign x_nand3 = ~x;
    assign z = x_nand3 ^ x;
  endmodule`).logic;
  graph.nodes.reverse();
  const original = structuredClone(graph);
  const { source, target, witness } = lowerXor(graph);
  assert.deepEqual(original, graph);
  assert.deepEqual(target.ports, graph.ports);
  assert.equal(witness.length, 2);
  assert.deepEqual(witness.find((n) => n.id === 'x').wires, [
    'x_nand1_1',
    'x_nand2_1',
    'x_nand3_1',
  ]);
  assert.equal(target.nodes.filter((n) => n.op === 'nand').length, 8);
  assert.ok(!target.nodes.some((n) => n.op === 'xor'));
  assert.deepEqual(compareLogic(source, target), { status: 'PASS', checked: 4 });
  assert.deepEqual(lowerXor(target).witness, []);
  target.nodes[0].args.fill('b');
  assert.equal(compareLogic(source, target).status, 'FAIL');
  assert.deepEqual(original, graph);
  graph.nodes[0].args[0] = graph.nodes[0].id;
  assert.throws(() => lowerXor(graph), / -> /);
});

test('the CLI maps the exact lowered graph and records all fresh signal origins', (t) => {
  const base = mkdtempSync(join(tmpdir(), 'hdl-lower-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const out = join(base, 'design');
  const input = fileURLToPath(new URL('../../docs/evidence/hdl/examples/half.v', import.meta.url));
  execFileSync(process.execPath, [
    fileURLToPath(new URL('../../scripts/hdl-import.mjs', import.meta.url)),
    input,
    out,
    'gates',
    '--lower-xor',
  ]);
  const read = (file) => JSON.parse(readFileSync(join(out, file)));
  const { source, target, witness } = read('lowering.json');
  assert.deepEqual(source, readVerilog(readFileSync(input, 'utf8')).logic);
  assert.deepEqual(target, read('logic.json'));
  const origins = read('origins.json');
  for (const wire of witness[0].wires) assert.equal(origins[wire].loweredFrom, witness[0].id);
  const { ir } = read('rebuilt.schematic.json');
  assert.equal(ir.components.length, 5);
  const rebuilt = checkPackage(ir, read('interface.json'));
  assert.deepEqual(compareLogic(source, rebuilt.logic), { status: 'PASS', checked: 4 });
});
