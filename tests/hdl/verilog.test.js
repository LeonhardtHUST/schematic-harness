import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { emitVerilog } from '../../packages/hdl/index.js';
import { checkPackage } from '../../packages/logic-devices/index.js';

const input = (name) => ({ name, direction: 'input', width: 1 });
const output = (name, source) => ({ name, direction: 'output', width: 1, source });
const logic = (ports, nodes) => ({ ir_version: 'logic-ir/1.0', module: 'example', ports, nodes });
const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const adder = checkPackage(
  read('../../docs/evidence/multistage/adder/input.ir.json'),
  read('../../docs/evidence/hdl/adder/interface.json'),
);
const styles = ['assign', 'structural'];

test('both forms map real package pins to exact driver lines and record unused hardware', () => {
  const reordered = structuredClone(adder.logic);
  reordered.ports.reverse();
  reordered.nodes.reverse();
  for (const style of styles) {
    const result = emitVerilog(adder.logic, { style });
    assert.deepEqual(emitVerilog(reordered, { style }), result);
    const { source, nodes, ports, moduleName, omittedNodeIds } = result;
    assert.equal(moduleName, 'adder');
    assert.equal(Object.keys(nodes).length, 9);
    assert.deepEqual(omittedNodeIds, ['GND', 'U3.B', 'U3.C', 'U3.D']);
    assert.doesNotMatch(source, /GND|U3_[BCD]/);
    assert.ok(source.endsWith('endmodule\n'));
    const lines = source.split('\n');
    const id = adder.logic.ports.find((p) => p.name === 'COUT').source;
    assert.equal(adder.origins[id].pins.Y, '3');
    assert.deepEqual(nodes[id].args, ['U1_A', 'U2_A']);
    assert.equal(
      lines[nodes[id].line - 1],
      style === 'assign' ? '  assign U3_A = ~(U1_A & U2_A);' : '  nand (U3_A, U1_A, U2_A);',
    );
    assert.match(lines[ports.COUT.line - 1], /^  output wire COUT,?$/);
    assert.equal(lines[ports.COUT.driverLine - 1], '  assign COUT = U3_A;');
  }
});

test('every supported operation emits explicit one-bit logic', () => {
  const cases = [
    ['zero', [], "1'b0"],
    ['one', [], "1'b1"],
    ['not', ['a'], '~a'],
    ['and', ['a', 'b'], 'a & b'],
    ['nand', ['a', 'b'], '~(a & b)'],
    ['or', ['a', 'b'], 'a | b'],
    ['nor', ['a', 'b'], '~(a | b)'],
    ['xor', ['a', 'b'], 'a ^ b'],
  ];
  for (const [op, args, expr] of cases) {
    const ir = logic([...args.map(input), output('Y', 'n')], [{ id: 'n', op, args }]);
    const assignment = '  assign n = ' + expr + ';';
    assert.ok(emitVerilog(ir).source.split('\n').includes(assignment));
    const gate = args.length ? '  ' + op + ' (n, ' + args.join(', ') + ');' : assignment;
    assert.ok(emitVerilog(ir, { style: 'structural' }).source.split('\n').includes(gate));
  }
});

test('direct port aliases and repeated operands retain their drivers', () => {
  const ir = logic(
    [input('x'), output('y', 'x'), output('z', 'n')],
    [{ id: 'n', op: 'xor', args: ['x', 'x'] }],
  );
  const { source } = emitVerilog(ir);
  assert.match(source, /assign y = x;/);
  assert.match(source, /assign n = x \^ x;/);
});

test('identifier normalization is collision-safe and never interpolates raw labels', () => {
  const labels = [
    '__proto__',
    'constructor',
    'x.y',
    'x-y',
    'x_y',
    'x_y_1',
    'wire',
    '_wire',
    '1',
    '$display',
    'A',
    'a',
    '门',
    '门\n`include "evil"',
  ];
  const ir = logic([...labels.map(input), output('output', '__proto__')], []);
  ir.module = 'module';
  const { source, ports, moduleName } = emitVerilog(ir);
  assert.equal(moduleName, '_module');
  const names = Object.values(ports).map((p) => p.name);
  assert.equal(new Set(names).size, labels.length + 1);
  for (const name of names) assert.match(name, /^[a-zA-Z_][a-zA-Z0-9_$]*$/);
  for (const s of ['__proto__', 'constructor', 'x_y', 'x_y_1', '_wire', 'A', 'a'])
    assert.equal(ports[s].name, s);
  assert.notEqual(ports.wire.name, 'wire');
  assert.notEqual(ports.output.name, 'output');
  assert.doesNotMatch(source, /[`"门]/);
});

test('invalid style and cycles in unused logic fail before emission', () => {
  assert.throws(() => emitVerilog(adder.logic, { style: 'rtl' }), TypeError);
  const ir = logic([input('i'), output('o', 'i')], [{ id: 'loop', op: 'not', args: ['loop'] }]);
  assert.throws(() => emitVerilog(ir), { code: 'COMBINATIONAL_CYCLE' });
});

// Explicit opt-in for the external compiler and simulator. The regular suite
// only generates source and never requires an installed HDL toolchain.
if (process.env.SCHEMATIC_TEST_ICARUS === '1') {
  test('Icarus simulates both emitted files and detects both incorrect carry vectors', (t) => {
    const cwd = mkdtempSync(join(tmpdir(), 'adder-v-'));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    function check(source, failures) {
      const file = join(cwd, 'adder.v');
      writeFileSync(file, source);
      const script = fileURLToPath(new URL('../../scripts/hdl-sim.mjs', import.meta.url));
      const run = spawnSync(process.execPath, [script, file], { encoding: 'utf8', timeout: 70000 });
      assert.equal(run.status, failures.length ? 1 : 0, run.stderr);
      assert.deepEqual(JSON.parse(run.stdout), {
        source: createHash('sha256').update(source).digest('hex'),
        vectors: 8,
        failures,
      });
    }
    for (const style of styles) {
      const { source, nodes } = emitVerilog(adder.logic, { style });
      check(source, []);
      const lines = source.split('\n');
      const { line, args } = nodes['U3.A'];
      lines[line - 1] = lines[line - 1].replace(args[1], args[0]);
      check(lines.join('\n'), ['011', '101']);

      // Cross-check all supported opcodes against the same independent
      // arithmetic bench, including a reserved word and colliding net names.
      const mixed = logic(
        [input('A'), input('B'), input('CIN'), output('SUM', 's'), output('COUT', 'c')],
        [
          { id: 'zero', op: 'zero', args: [] },
          { id: 'one', op: 'one', args: [] },
          { id: 'xor', op: 'xor', args: ['A', 'B'] },
          { id: 's', op: 'xor', args: ['xor', 'CIN'] },
          { id: 'c.0', op: 'and', args: ['A', 'B'] },
          { id: 'c_0', op: 'nand', args: ['xor', 'CIN'] },
          { id: 'c.1', op: 'not', args: ['c_0'] },
          { id: 'carry', op: 'or', args: ['c.0', 'c.1'] },
          { id: 'inverted', op: 'nor', args: ['carry', 'zero'] },
          { id: 'c', op: 'nand', args: ['inverted', 'one'] },
        ],
      );
      mixed.module = 'adder';
      check(emitVerilog(mixed, { style }).source, []);
    }
  });
}
