import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runERC } from '../../packages/core/erc.js';
import { compareLogic } from '../../packages/equivalence/index.js';
import { buildSchematic } from '../../packages/hdl/import.js';
import { emitVerilog } from '../../packages/hdl/index.js';
import { readVector } from '../../packages/hdl/read-vector.js';
import { readVerilog, VerilogError } from '../../packages/hdl/read-verilog.js';
import { evaluateLogic } from '../../packages/logic/index.js';
import { checkPackage } from '../../packages/logic-devices/index.js';

const fixture = (file) =>
  readFileSync(new URL('../../docs/evidence/hdl/vector/' + file, import.meta.url), 'utf8');
const source = fixture('lanes.v');
const fragment = (pos) => source.slice(pos.offset, pos.endOffset);
const vector = (body) => 'module m(input [1:0] A,output [1:0] Y); ' + body + ' endmodule';

function reject(text, code) {
  assert.throws(
    () => readVector(text),
    (e) => {
      assert.ok(e instanceof VerilogError, e);
      if (code) assert.equal(e.code, code, e.message);
      assert.ok(e.line >= 1 && e.column >= 1 && e.offset >= 0);
      return true;
    },
    text,
  );
}

test('vector reading is opt-in and preserves declaration order, direction and original source locations', () => {
  assert.throws(() => readVerilog(source), { code: 'UNSUPPORTED_TOKEN' });
  assert.throws(() => readVerilog('module m(input a,output y);assign y=a[0];endmodule'), {
    code: 'UNSUPPORTED_TOKEN',
  });
  const { logic, origins, buses } = readVector(source);
  assert.deepEqual(buses.B, {
    direction: 'input',
    left: 0,
    right: 3,
    width: 4,
    bits: [0, 1, 2, 3].map((index) => ({ name: 'B_' + index, index })),
  });
  assert.deepEqual(
    buses.A.bits.map((b) => b.index),
    [3, 2, 1, 0],
  );
  assert.deepEqual(
    buses.Y.bits.map((b) => b.index),
    [4, 5, 6, 7],
  );
  assert.equal(buses.Y.direction, 'output');
  assert.equal(buses.T.direction, 'wire');
  assert.equal(logic.ports.length, 12);
  assert.ok(logic.ports.every((p) => p.width === 1));
  assert.equal(fragment(origins.A_2), 'A');
  assert.equal(fragment(origins.T_4.declaration), 'T');
  assert.equal(fragment(origins.Y_4.assignment), "assign Y[4:5] = T[5:4] ^ 2'b10");
  assert.equal(fragment(origins[origins.Y_5.driver]), "T[5:4] ^ 2'b10");
  assert.equal(origins.Y_7.assignment.line, 6);
  assert.equal(origins.Y_7.assignment.column, 3);
});

test('grouped declarations, equal-width operators, single-index vectors and scalar ports', () => {
  const { logic, buses } = readVector(`module m(input [1:2] a,b, input [0:0] s, input en,
    output [5:4] y, output z);
    wire [3:2] p,q;
    assign p = ~a & b | 2'b10;
    assign q = ~(b ^ (a | 2'b01));
    assign y = p ^ q;
    assign z = en ^ s[0] ^ a[2:2];
  endmodule`);
  assert.deepEqual(buses.s.bits, [{ name: 's_0', index: 0 }]);
  assert.deepEqual(buses.en, {
    direction: 'input',
    left: null,
    right: null,
    width: 1,
    bits: [{ name: 'en', index: null }],
  });
  for (let n = 0; n < 64; n++) {
    const a = n & 3,
      b = (n >> 2) & 3,
      s = (n >> 4) & 1,
      en = n >> 5;
    const y = ((~a & b) | 2) ^ ~(b ^ (a | 1));
    const inputs = { a_1: a >> 1, a_2: a & 1, b_1: b >> 1, b_2: b & 1, s_0: s, en };
    assert.deepEqual(evaluateLogic(logic, inputs), {
      y_5: (y >> 1) & 1,
      y_4: y & 1,
      z: en ^ s ^ (a & 1),
    });
  }
});

test('structural primitives connect scalar pins or explicit bit-selects without implicit vector conversion', () => {
  const shape = (body) => `module pin(input [0:2] A, input b, output [7:2] y);
    wire [2:0] t;
    ${body}
    assign y[4:2] = t;
  endmodule`;
  const structural = readVector(
    shape(`
    not inv(t[2], A[0]);
    xor (t[1], A[1], b);
    and (t[0], A[2], b);
    nand (y[7], t[2], t[1]);
    nor (y[6], t[1], t[0]);
    or (y[5], t[2], t[0]);
  `),
  );
  const assign = readVector(
    shape(`
    assign t[2] = ~A[0];
    assign t[1] = A[1] ^ b;
    assign t[0] = A[2] & b;
    assign y[7] = ~(t[2] & t[1]);
    assign y[6] = ~(t[1] | t[0]);
    assign y[5] = t[2] | t[0];
  `),
  );
  assert.equal(structural.origins.t_2.instance, 'inv');
  assert.deepEqual(compareLogic(structural.logic, assign.logic), { status: 'PASS', checked: 16 });
  for (const body of [
    'and (Y,A,A);',
    'not (Y[0],A);',
    'not (Y[0:0],A[0]);',
    "and (Y[0], A[0], 1'b1);",
    'not (Y[0], ~A[0]);',
    'not (Y[0], A[0], A[1]);',
    'xor A(Y[0], A[0], A[1]);',
    'not u(Y[0], A[0]); not u(Y[1], A[1]);',
    'not u(Y[0], A[0]); wire [1:0] u;',
    'not (Y[0], A[0]);assign Y=A;',
  ])
    reject(vector(body));
  reject('module m(input [0:0] a,output y);not(y,a);endmodule', 'VECTOR_PIN');
});

test('fail before truncating, extending or reversing slices and reject all overlapping drivers and loops', () => {
  for (const [body, code] of [
    ['assign Y=A[0];', 'WIDTH_MISMATCH'],
    ["assign Y=A & 1'b1;", 'WIDTH_MISMATCH'],
    ['assign Y[1]=~A;', 'WIDTH_MISMATCH'],
    ['assign Y=A[2:1];', 'INDEX_RANGE'],
    ['assign Y[2]=A[0];', 'INDEX_RANGE'],
    ['assign Y=A[0:1];', 'REVERSED_SELECT'],
    ['assign Y[0:1]=A;', 'REVERSED_SELECT'],
    ['assign Y=A[A];', 'INVALID_INDEX'],
    ['assign Y=A[0:];', 'INVALID_INDEX'],
    ['assign Y=A;assign Y[0]=A[0];', 'MULTIPLE_DRIVERS'],
    ['assign Y[0]=A[1];', 'UNDRIVEN_NET'],
    ['assign Y=A; assign A[0]=A[1];', 'INPUT_DRIVER'],
    ['assign Y[0]=~Y[1];assign Y[1]=Y[0];', 'COMBINATIONAL_CYCLE'],
    ['assign Y=A; wire [1:0] t; assign t=~t;', 'COMBINATIONAL_CYCLE'],
    ['assign Y[0]=A_0; assign Y[1]=A_1;', 'IMPLICIT_NET'],
    ['wire A_0;assign Y=A;', 'FLAT_NAME_COLLISION'],
  ])
    reject(vector(body), code);
  reject('module m(input [0:1] a, output [1:0] y);assign y=a[1:0];endmodule', 'REVERSED_SELECT');
  reject('module m(input a,output y);assign y=a[0];endmodule', 'SCALAR_SELECT');
  reject('module m(input VCC, output y);assign y=~VCC;endmodule', 'RESERVED_PORT');
  reject('module m(input a$b,output y);assign y=~a$b;endmodule', 'RESERVED_PORT');
  assert.equal(
    readVector(
      'module m(input a,output y);wire _$expr1; assign _$expr1=~a; assign y=_$expr1; endmodule',
    ).logic.nodes[0].id,
    '_$expr1',
  );
  const bad = source.replace('T[5:4]', 'T[4:5]');
  assert.throws(() => readVector(bad), {
    code: 'REVERSED_SELECT',
    line: 4,
    column: 21,
    offset: bad.indexOf('4:5] ^'),
  });
});

test('unsupported syntax, unknown bits, implicit sizing and expansion beyond explicit limits fail closed', () => {
  for (const expr of [
    "2'b1",
    "2'b111",
    "2'b1z",
    "2'bX0",
    "2'b?1",
    "2'h3",
    '0',
    '-1',
    'A+1',
    'A || A',
    'A[0] ? A : A',
    '{A[0],A[1]}',
    'A[0+:2]',
    'A[0][0]',
    'A A',
    'A |',
    '',
  ])
    reject(vector('assign Y=' + expr + ';'));
  for (const body of [
    'and (Y,A,A);',
    'always @* Y=A;',
    'assign #1 Y=A;',
    'wire [1:0] S=A; assign Y=S;',
    'assign Y=A; endmodule module other();',
  ])
    reject(vector(body));
  for (const shape of [
    'signed [1:0]',
    '[3:2][1:0]',
    '[N:0]',
    "[2'd1:0]",
    '[-1:0]',
    '[65536:65535]',
  ])
    reject('module m(input ' + shape + ' A,output [1:0] Y);assign Y=A;endmodule');
  reject('module m(input [256:0] a,output y);assign y=a[0];endmodule', 'VECTOR_LIMIT');
  const names = Array.from({ length: 17 }, (_, i) => 'x' + i);
  reject(
    'module m(input [255:0] ' + names.join(',') + ', output y);assign y=x0[0];endmodule',
    'VECTOR_LIMIT',
  );
  reject(
    'module m(input [255:0] a, output [255:0] y);assign y=' + 'a & '.repeat(140) + 'a;endmodule',
    'VECTOR_LIMIT',
  );
});

// Independent pin ordering and truth table; never derive either from buses.
const inputs = ['A_3', 'A_2', 'A_1', 'A_0', 'B_0', 'B_1', 'B_2', 'B_3'];
const outputs = ['Y_4', 'Y_5', 'Y_6', 'Y_7'];
const bits = (names, n) =>
  Object.fromEntries(names.map((id, i) => [id, (n >> (names.length - 1 - i)) & 1]));
function expected(n) {
  const a = n >> 4,
    b = n & 15,
    x = a ^ b;
  return (((x & 3) ^ 2) << 2) | (x & 8 ? 0 : 2) | (((x >> 2) | (a >> 1)) & 1);
}

function roundtrip() {
  const parsed = readVector(source);
  const pass = { status: 'PASS', checked: 256 };
  const exports = [];
  for (const mode of ['gates', 'packages']) {
    const { ir, contract, comparison } = buildSchematic(parsed, mode);
    assert.deepEqual(comparison, pass);
    assert.ok(runERC(ir).valid);
    const recovered = checkPackage(ir, contract).logic;
    for (let n = 0; n < 256; n++)
      assert.deepEqual(
        evaluateLogic(recovered, bits(inputs, n)),
        bits(outputs, expected(n)),
        mode + ' ' + n,
      );
    for (const style of ['assign', 'structural']) {
      const { source: text } = emitVerilog(recovered, { style });
      assert.deepEqual(compareLogic(parsed.logic, readVerilog(text).logic), pass);
      exports.push({ mode, style, text });
    }
  }
  return exports;
}

test('lanes matches 256 independent vectors through both mappings and all four scalar exports', () => {
  roundtrip();
});

test('a legal but wrong slice or reversed declaration changes the expected output pins', () => {
  for (const [mutant, pins] of [
    [source.replace('T[5:4]', 'T[7:6]'), ['Y_5']],
    [source.replace('[0:3] B', '[3:0] B'), ['Y_5', 'Y_6']],
  ]) {
    const result = compareLogic(readVector(source).logic, readVector(mutant).logic);
    assert.equal(result.status, 'FAIL');
    assert.deepEqual(result.counterexample.inputs, bits(inputs, 1));
    assert.deepEqual(result.counterexample.differentOutputs, pins);
  }
});

if (process.env.SCHEMATIC_TEST_HDL === '1')
  test('Icarus checks ascending and descending vector wiring and all four actual scalar exports', (t) => {
    const cwd = mkdtempSync(join(tmpdir(), 'hdl-vector-'));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    writeFileSync(join(cwd, 'tb.v'), fixture('tb.v'));
    const options = { cwd, encoding: 'utf8', timeout: 30000 };
    const base = process.env.IVERILOG_BASE;
    const binary = (n, width) => n.toString(2).padStart(width, '0');
    const rows = Array.from({ length: 256 }, (_, n) => binary(n, 8) + ' ' + binary(expected(n), 4));
    for (const { mode, style, text } of [{ text: source }, ...roundtrip()]) {
      writeFileSync(join(cwd, 'dut.v'), text);
      execFileSync(
        'iverilog',
        [
          ...(base ? ['-B', base] : []),
          '-g2005',
          ...(mode ? ['-DSCALAR'] : []),
          '-s',
          'tb',
          '-o',
          'out.vvp',
          'dut.v',
          'tb.v',
        ],
        options,
      );
      const actual = execFileSync('vvp', ['out.vvp'], options).trim().split(/\r?\n/);
      assert.deepEqual(actual, rows, mode ? mode + ' ' + style : 'original');
    }
  });
