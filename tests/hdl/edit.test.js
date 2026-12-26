import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  add,
  connect,
  cut,
  devices,
  index,
  logicWires,
  prepare,
  remove,
  rename,
} from '../../packages/editor/model.js';
import { compareLogic } from '../../packages/equivalence/index.js';
import { importVerilog } from '../../packages/hdl/import.js';
import { readVerilog } from '../../packages/hdl/read-verilog.js';
import { checkPackage } from '../../packages/logic-devices/index.js';
import { createOperations } from '../../packages/protocol/operations.js';

const source = 'module t(input A,B,output Y);wire w=A&B;assign Y=~w;endmodule';
for (const mode of ['gates', 'packages'])
  test(
    'editable ' + mode + ' refreshes only derived observations after rename, cut and reconnect',
    async () => {
      const { logic, ir, contract } = importVerilog(source, mode);
      const p = prepare({ ir });
      rename(p, 'N1', 'TMP');
      assert.deepEqual(p.ir.source.logic_units, {});
      assert.equal(compareLogic(logic, checkPackage(p.ir, contract).logic).status, 'PASS');
      const i = p.layout.wires.findIndex((w) => index(p).get(w.a).net === 'TMP');
      assert.notEqual(i, -1);
      const { a, b, bends } = p.layout.wires[i];
      cut(p, i);
      assert.throws(() => checkPackage(p.ir, contract));
      assert.deepEqual(p.ir.observations.wires, logicWires(p.ir.components));
      connect(p, a, b, bends);
      const reloaded = prepare(JSON.parse(JSON.stringify(p)));
      const result = await createOperations({}).operate({
        action: 'verilog',
        ir: reloaded.ir,
        options: { style: 'assign', contract },
      });
      assert.ok(result.ok, result.error?.message);
      assert.deepEqual(compareLogic(logic, readVerilog(result.data.source).logic), {
        status: 'PASS',
        checked: 4,
      });
    },
  );

test('editing a generated-looking drawing never rewrites Reader data or conflicting evidence', () => {
  for (const modify of [
    (ir) => {
      ir.provenance = { reader: {} };
    },
    (ir) => {
      ir.source.kind = 'photo';
    },
    (ir) => {
      ir.observations.wires[0].net_labels = ['bad'];
    },
    (ir) => {
      ir.observations.crossings.push({ id: 'c1' });
    },
    (ir) => {
      ir.uncertainties.push({ target: 'w1' });
    },
  ]) {
    const { ir } = importVerilog(source, 'gates');
    modify(ir);
    const p = prepare({ ir });
    rename(p, 'N1', 'T');
    assert.deepEqual(p.ir.observations, ir.observations);
  }
});

test('new gate symbols are extractable and deleting a connected symbol drops obsolete pin observations', () => {
  for (const op of ['and', 'or', 'not', 'xor', 'nand', 'nor']) {
    const args = op === 'not' ? 'A' : 'A,B';
    const { ir, contract, logic } = importVerilog(
      'module t(input ' + args + ',output Y);' + op + '(Y,' + args + ');endmodule',
      'gates',
    );
    const p = prepare({ ir });
    const id = add(
      p,
      devices.find(([, label]) => label === op.toUpperCase()),
      { x: 0, y: 0 },
    );
    const gate = p.ir.components.find((c) => c.id === id);
    assert.equal(gate.device_class, 'logic_gate');
    for (const pin of Object.keys(gate.terminals))
      connect(p, JSON.stringify(['G1', 'terminals', pin]), JSON.stringify([id, 'terminals', pin]));
    remove(p, new Set([id]));
    assert.deepEqual(p.ir.observations.wires, ir.observations.wires);
    assert.equal(compareLogic(logic, checkPackage(p.ir, contract).logic).status, 'PASS');
    p.ir.components[0] = { ...gate, terminals: { ...ir.components[0].terminals }, id: 'G1' };
    assert.equal(compareLogic(logic, checkPackage(p.ir, contract).logic).status, 'PASS');
  }
});
