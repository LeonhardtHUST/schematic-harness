import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { emitVerilog } from '../../packages/hdl/index.js';
import { readVerilog, VerilogError } from '../../packages/hdl/read-verilog.js';
import { compareLogic } from '../../packages/equivalence/index.js';
import { evaluateLogic } from '../../packages/logic/index.js';

const fixture = (path) =>
  readFileSync(new URL('../../docs/evidence/hdl/' + path, import.meta.url), 'utf8');
const single = (body) => 'module main(input a,b,output y); ' + body + ' endmodule';
const fragment = (source, span) => source.slice(span.offset, span.endOffset);
function reject(source, code) {
  assert.throws(
    () => readVerilog(source),
    (error) => {
      assert.ok(error instanceof VerilogError, error);
      if (code) assert.equal(error.code, code, error.message);
      assert.ok(error.offset >= 0 && error.line >= 1 && error.column >= 1);
      return true;
    },
  );
}

test('both archived styles recover all nine drivers with their original names and source spans', () => {
  const hand = readVerilog(fixture('yosys/adder.v'));
  for (const style of ['assign', 'structural']) {
    const source = fixture('adder/' + style + '.v');
    const { logic, origins } = readVerilog(source);
    assert.equal(logic.module, 'adder');
    assert.equal(logic.nodes.length, 9);
    assert.equal(
      logic.nodes.every((n) => n.op === 'nand'),
      true,
    );
    assert.equal(origins.U3_A.line, 25);
    assert.equal(origins.U3_A.column, 3);
    assert.equal(fragment(source, origins.U3_A.declaration), 'U3_A');
    assert.equal(fragment(source, origins.COUT), 'COUT');
    assert.equal(origins.COUT.driver, 'U3_A');
    assert.equal(fragment(source, origins.COUT.assignment), 'assign COUT = U3_A');
    assert.equal(emitVerilog(logic, { style }).source, source);
    assert.deepEqual(compareLogic(hand.logic, logic), { status: 'PASS', checked: 8 });
    const driver = fragment(source, origins.U3_A);
    const mutant = readVerilog(source.replace(driver, driver.replace('U2_A', 'U1_A')));
    const bad = compareLogic(logic, mutant.logic);
    assert.equal(bad.status, 'FAIL');
    assert.deepEqual(bad.counterexample.inputs, { A: 0, B: 1, CIN: 1 });
    assert.deepEqual(bad.counterexample.differentOutputs, ['COUT']);
  }
});

test('scalar precedence, grouped ANSI ports, ternary, constants, aliases and forward drivers', () => {
  const source = `module mux(input wire a,b,c,s,output wire y,z,k,j);
  wire t, w;
  assign y=s ? a : c ? b : a ^ c;
  assign z=a | ~b & c ^ s;
  assign k=w;
  assign w=t;
  wire n=~(a | b), both=a&b;
  assign t=(n ^ both) & 1'B1;
  assign j=k | 1'b0;
endmodule`;
  const { logic, origins } = readVerilog(source);
  assert.equal(
    logic.nodes.some((n) => n.op === 'nor'),
    true,
  );
  assert.equal(origins.j.driver.startsWith('$expr'), true);
  assert.equal(origins.k.driver, 't');
  assert.equal(origins.t.aliases[0].name, 'w');
  for (let n = 0; n < 16; n++) {
    const [a, b, c, s] = [3, 2, 1, 0].map((i) => (n >> i) & 1);
    const k = Number(a === b);
    assert.deepEqual(evaluateLogic(logic, { a, b, c, s }), {
      y: s ? a : c ? b : a ^ c,
      z: a | (((1 - b) & c) ^ s),
      k,
      j: k,
    });
  }
  for (const style of ['assign', 'structural']) {
    const round = readVerilog(emitVerilog(logic, { style }).source);
    assert.equal(compareLogic(logic, round.logic).status, 'PASS');
  }
});

test('named primitive instances, comments, CRLF and UTF-16 offsets', () => {
  const source =
    '/*test 🐞*/\r\nmodule h(input a,b,output y,z);\r\n// 摘要\r\nxor U1(y,a,b);\r\nand U2(z,a,b); endmodule';
  const { logic, origins } = readVerilog(source);
  assert.equal(origins.y.assignment.instance, 'U1');
  assert.equal(origins.z.assignment.line, 5);
  assert.equal(fragment(source, origins.z.assignment), 'and U2(z,a,b)');
  assert.deepEqual(evaluateLogic(logic, { a: 1, b: 1 }), { y: 0, z: 1 });
  const bad = source.replace('U2(z,a,b)', 'U2(z,q,b)');
  assert.throws(() => readVerilog(bad), {
    name: 'VerilogError',
    code: 'IMPLICIT_NET',
    line: 5,
    column: 10,
    offset: bad.indexOf('q'),
  });
});

test('arbitrary labels emitted as simple names do not get mistaken for keywords or inherited properties', () => {
  const { logic, origins } = readVerilog(
    'module proto(input __proto__, constructor,output toString); assign toString = __proto__ ^ constructor; endmodule',
  );
  assert.equal(Object.hasOwn(origins, '__proto__'), true);
  assert.deepEqual(evaluateLogic(logic, { ['__proto__']: 1, constructor: 0 }), { toString: 1 });
  assert.equal(
    readVerilog("module dc(output y); assign y=1'b1; endmodule").logic.nodes[0].op,
    'one',
  );
});

test('reject every undeclared, duplicated or unconnected signal and both alias and logic cycles', () => {
  for (const [body, code] of [
    ['assign y=x;', 'IMPLICIT_NET'],
    ['assign y=x; wire x=a;', 'IMPLICIT_NET'],
    ['assign x=a; assign y=b;', 'IMPLICIT_NET'],
    ['and (y,a,x);', 'IMPLICIT_NET'],
    ['assign a=b; assign y=b;', 'INPUT_DRIVER'],
    ['assign y=b; not (y,a);', 'MULTIPLE_DRIVERS'],
    ['wire w=a; assign w=b; assign y=a;', 'MULTIPLE_DRIVERS'],
    ['wire a; assign y=b;', 'DUPLICATE_NAME'],
    ['wire s; not s(y,a);', 'DUPLICATE_NAME'],
    ['wire s; not inv(y,a); not inv(s,b);', 'DUPLICATE_NAME'],
    ['wire s; assign y=b;', 'UNDRIVEN_NET'],
    ['', 'UNDRIVEN_NET'],
    ['assign y=y;', 'COMBINATIONAL_CYCLE'],
    ['wire c,d; assign c=d; assign d=c; assign y=a;', 'COMBINATIONAL_CYCLE'],
    ['wire c,d; assign c=d; assign d=~c; assign y=a;', 'COMBINATIONAL_CYCLE'],
    ['assign y=~(a & y);', 'COMBINATIONAL_CYCLE'],
  ])
    reject(single(body), code);
});

test('reject truncation, four-state data, timing, preprocessing and unsupported grammar before lowering', () => {
  for (const body of [
    'assign y=0;',
    "assign y=2'b11;",
    "assign y=1'b11;",
    "assign y=1'bx;",
    "assign y=1'BZ;",
    "assign y=1'b?;",
    'wire [0:0] w; assign y=w;',
    'wire signed w; assign y=w;',
    'assign y=a[0];',
    'assign y=a+b;',
    'wire w, t=a; assign w=a; assign y=t;',
    'assign y=~~a;',
    'assign y=~&a;',
    'assign y=a^~b;',
    'assign y=a && b;',
    'assign y={a,b};',
    'assign y=a?b;',
    'assign #2 y=a;',
    'wire x; assign y=x; always @* x=a;',
    'bufif1 (y,a,b);',
    'not (y,a,b);',
    'xor (y,a,b,b);',
    'and (y,a);',
    'm u(y,a,b);',
    '/* synthesis translate_off */ assign y=a;',
    'assign y=a; /*',
    'assign y=$random;',
    'assign y=a; endmodule module other(output z); assign z=a;',
  ])
    reject(single(body));
  for (const source of [
    'module m(y); output y; endmodule',
    'module m(input a); endmodule',
    'module x(inout a, output y); assign y=a; endmodule',
    'module m(input a,output reg y); assign y=a; endmodule',
    'module m(input a,output a); endmodule',
    'module nand(input a,output y); assign y=a; endmodule',
    'module x(input a,output y); assign y=a;',
    '`include "example.v"\n' + single('assign y=a;'),
    'module m(input a,output y); assign y=a; endmodule garbage',
  ])
    reject(source);
});

test('explicit resource limits and iterative alias resolution bound malformed and deep inputs', () => {
  reject(null, 'INVALID_SOURCE');
  reject(' '.repeat(1048577), 'SOURCE_LIMIT');
  reject(';'.repeat(120001), 'SOURCE_LIMIT');
  reject(single('assign y=' + '('.repeat(129) + 'a' + ')'.repeat(129) + ';'), 'DEPTH_LIMIT');
  const names = Array.from({ length: 8000 }, (_, i) => 'w' + i);
  const source = single(
    'wire ' +
      names.join(',') +
      '; assign y=w0; ' +
      names.map((id, i) => 'assign ' + id + '=' + (names[i + 1] ?? 'a') + ';').join('\n'),
  );
  const { logic, origins } = readVerilog(source);
  assert.equal(origins.a.aliases.length, names.length);
  assert.equal(logic.nodes.length, 0);
  assert.deepEqual(evaluateLogic(logic, { a: 1, b: 0 }), { y: 1 });
});
