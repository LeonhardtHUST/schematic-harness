import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runERC } from '../../packages/core/erc.js';
import { compareLogic } from '../../packages/equivalence/index.js';
import { readHierarchy } from '../../packages/hdl/read-hierarchy.js';
import { readVector } from '../../packages/hdl/read-vector.js';
import { readVerilog, tokenizeVerilog, VerilogError } from '../../packages/hdl/read-verilog.js';
import { evaluateLogic } from '../../packages/logic/index.js';
import { checkPackage } from '../../packages/logic-devices/index.js';

const path = (file) => fileURLToPath(new URL('../../' + file, import.meta.url));
const input = path('docs/evidence/hdl/hierarchy/nested.v');
const script = path('scripts/hdl-hierarchy.mjs');
const read = (file) => readFileSync(file, 'utf8');
const source = read(input);
const top = 'nested';
const parse = (text, parameters) => readHierarchy(text, { top, parameters });
const span = ({ offset, endOffset }) => source.slice(offset, endOffset);
const expected = (w) => ({ status: 'PASS', checked: 2 ** (2 * (w + 1)) });

function reject(text, code, parameters) {
  assert.throws(
    () => parse(text, parameters),
    (error) => {
      assert.ok(error instanceof VerilogError, error);
      assert.equal(error.code, code, error.message);
      assert.ok(error.line > 0 && error.column > 0 && error.offset >= 0);
      return true;
    },
  );
}

test('additional punctuation is accepted only by the selected lexer mode', () => {
  for (const legacy of [readVerilog, readVector])
    assert.throws(() => legacy(source), { code: 'UNSUPPORTED_TOKEN' });
  for (const symbol of ['#', '.', '+', '-', '@', '!', '<=', '<'])
    assert.throws(() => tokenizeVerilog(symbol), { code: 'UNSUPPORTED_TOKEN' });
  assert.deepEqual(
    tokenizeVerilog('q<=!d@', { sequential: true }).map((t) => t.text),
    ['q', '<=', '!', 'd', '@', ''],
  );
  for (const symbol of ['#', '.', '+', '-', '<'])
    assert.throws(() => tokenizeVerilog(symbol, { sequential: true }), {
      code: 'UNSUPPORTED_TOKEN',
    });
  for (const symbol of ['@', '!', '<=', '<'])
    assert.throws(() => tokenizeVerilog(symbol, { hierarchy: true }), {
      code: 'UNSUPPORTED_TOKEN',
    });
});

test('explicit tops, nested overrides and distinct paths for repeated source spans', () => {
  assert.throws(() => readHierarchy(source), { code: 'UNKNOWN_TOP' });
  assert.throws(() => readHierarchy(source, { top: 'absent' }), { code: 'UNKNOWN_TOP' });
  const { instances, origins, buses, logic } = parse(source, { W: 3 });
  assert.deepEqual(
    instances.map((i) => [i.path, i.parameters]),
    [
      ['nested', { W: 3 }],
      ['nested.low', { BITS: 3 }],
      ['nested.low.inner', { LAST: 2 }],
      ['nested.high', { BITS: 1 }],
      ['nested.high.inner', { LAST: 0 }],
    ],
  );
  assert.equal(span(instances[2]), 'mix #(.LAST(BITS-1)) inner (.B(M), .Y(mixed), .A(X));');
  assert.deepEqual(
    buses.B.bits.map((b) => b.index),
    [0, 1, 2, 3],
  );
  assert.equal(buses[instances[2].signals.A].width, 3);
  assert.equal(buses[instances[4].signals.A].width, 1);
  assert.equal(span(origins.Y_3.assignment), '.Z(Y[W])');
  assert.equal(origins[origins.Y_3.driver].instancePath, 'nested.high');
  const locations = logic.nodes.filter((n) => n.op === 'xor').map((n) => origins[n.id]);
  assert.equal(locations.length, 4);
  assert.equal(new Set(locations.map(span)).size, 1);
  assert.equal(span(locations[0]), 'assign Y = A ^ B');
  assert.deepEqual(locations.map((p) => p.instancePath).sort(), [
    'nested.high.inner',
    'nested.low.inner',
    'nested.low.inner',
    'nested.low.inner',
  ]);
  const leaf = readHierarchy(source, { top: 'mix', parameters: { LAST: 0 } });
  assert.equal(leaf.instances.length, 1);
  assert.deepEqual(evaluateLogic(leaf.logic, { A_0: 1, B_0: 0 }), { Y_0: 1 });
});

test('dependent defaults, carry through a named override, local primitives and constants', () => {
  const text = `module inv #(parameter W=1, LAST=W-1) (input [LAST:0] A, output [LAST:0] Y);
    assign Y=~A;
    endmodule
    module nested #(parameter integer MSB=0, parameter STEP=1)(input [MSB:0] A, output [MSB:0] Y, output z);
    wire [MSB:0] d;
    inv #(.W(MSB+STEP)) u1(.Y(d),.A(A));
    inv #(.W(MSB+STEP)) u2(.A(d),.Y(Y));
    inv u3(.A(1'b0),.Y(z));
    endmodule`;
  const parsed = parse(text, { MSB: 1 });
  assert.deepEqual(parsed.instances[1].parameters, { W: 2, LAST: 1 });
  assert.deepEqual(evaluateLogic(parsed.logic, { A_0: 0, A_1: 1 }), { Y_0: 0, Y_1: 1, z: 1 });
  const repeated = `module f(input a,output y);not inv(y,a);endmodule
    module nested(input a,output y);wire x; f p(.a(a),.y(x)); f q(.a(x),.y(y));endmodule`;
  const stage = parse(repeated);
  assert.deepEqual(evaluateLogic(stage.logic, { a: 1 }), { y: 1 });
  assert.deepEqual(
    stage.logic.nodes.map((n) => stage.origins[n.id].instancePath),
    ['nested.p', 'nested.q'],
  );
});

test('reject invalid parameters, port names, width coercion, duplicate declarations and recursion', () => {
  for (const value of [-1, '2', 2.5, 65536, NaN]) reject(source, 'PARAMETER_RANGE', { W: value });
  reject(source, 'PARAMETER_RANGE', { W: 0 });
  reject(source, 'UNKNOWN_PARAMETER', { BITS: 2 });
  reject(source, 'INVALID_PARAMETER', []);
  reject(source + source, 'DUPLICATE_MODULE');
  for (const [before, after, code] of [
    ['parameter integer W = 2', 'parameter W = W', 'INVALID_PARAMETER'],
    ['parameter integer W = 2', 'parameter W = 65536', 'PARAMETER_RANGE'],
    ['BITS(W)', 'WIDTH(W)', 'UNKNOWN_PARAMETER'],
    ['BITS(W)', 'BITS(W),.BITS(1)', 'DUPLICATE_BINDING'],
    ['BITS(W)', 'BITS(A)', 'INVALID_PARAMETER'],
    ['BITS(W)', 'BITS(W+65535)', 'PARAMETER_RANGE'],
    ['BITS(W)', 'BITS(2*W)', 'UNSUPPORTED_TOKEN'],
    ['.X(A[W-1:0])', 'A[W-1:0]', 'SYNTAX'],
    ['.X(A[W-1:0]), ', '', 'MISSING_PORT'],
    ['.X(A[W-1:0])', '.X(A[W-1:0]),.foo(A)', 'UNKNOWN_PORT'],
    ['.X(A[W-1:0])', '.X(A),.X(A)', 'DUPLICATE_BINDING'],
    ['.X(A[W-1:0])', '.X(A)', 'WIDTH_MISMATCH'],
    ['.Z(Y[W-1:0])', '.Z(Y)', 'WIDTH_MISMATCH'],
    ['.X(A[W-1:0])', '.X(A[0:W-1])', 'REVERSED_SELECT'],
    ['.X(A[W-1:0])', '.X(A[W+1:0])', 'INDEX_RANGE'],
    ['.Z(Y[W])', ".Z(1'b0)", 'OUTPUT_TARGET'],
    ['.Z(Y[W])', '.Z(Y[0])', 'MULTIPLE_DRIVERS'],
    ['.Z(Y[W])', '.Z(A[W])', 'INPUT_DRIVER'],
    ['.X(A[W])', '.X(Y[W])', 'COMBINATIONAL_CYCLE'],
    ['assign Z = mixed & X;', 'assign Z = mixed & A;', 'IMPLICIT_NET'],
    ['assign Z = mixed & X;', 'assign Z = mixed & X; assign X=Z;', 'MULTIPLE_DRIVERS'],
    ['assign Z = mixed & X;', '', 'UNDRIVEN_NET'],
    ['lane #', 'missing #', 'UNKNOWN_MODULE'],
    ['high (', 'low (', 'DUPLICATE_NAME'],
    ['high (', 'A (', 'DUPLICATE_NAME'],
    ['wire [BITS-1:0] mixed;', 'wire BITS;', 'DUPLICATE_NAME'],
    ['assign Y = A ^ B;', 'nested recurse(.A(A),.B(B),.Y(Y));', 'RECURSIVE_MODULE'],
    ['assign Y = A ^ B;', 'mix self(.A(A),.B(B),.Y(Y));', 'RECURSIVE_MODULE'],
  ])
    reject(source.replace(before, after), code);
});

test('reject malformed expressions even in a definition outside the chosen tree', () => {
  for (const expr of ['', 'a |', 'a a', '(a', 'a)']) {
    reject(
      source + '\nmodule unused(input a,output b); assign b=' + expr + '; endmodule',
      'SYNTAX',
    );
  }
});

test('bounded elaboration stops expansion of short source before allocating an exponential tree', () => {
  let tree = 'module f0(input a,output y);assign y=~a;endmodule\n';
  for (let i = 1; i <= 12; i++) {
    const prev = 'f' + (i - 1);
    const name = i === 12 ? 'nested' : 'f' + i;
    tree +=
      'module ' +
      name +
      '(input a,output y);wire x;' +
      prev +
      ' p(.a(a),.y(x));' +
      prev +
      ' q(.a(x),.y(y));endmodule\n';
  }
  reject(tree, 'HIERARCHY_LIMIT');
  reject(source.replace('BITS(W)', 'BITS(W' + '+0'.repeat(16) + ')'), 'HIERARCHY_LIMIT');
  reject(source, 'VECTOR_LIMIT', { W: 256 });
});

test('a legal but swapped connection changes exactly the affected branch', () => {
  const wrong = source.replace('.M(B[0]), .X(A[W])', '.M(A[W]), .X(B[0])');
  const result = compareLogic(parse(source).logic, parse(wrong).logic);
  assert.equal(result.status, 'FAIL');
  assert.deepEqual(result.counterexample.differentOutputs, ['Y_2']);
});

function simulate(cwd, file, w, flat) {
  const opts = { cwd, encoding: 'utf8', timeout: 30000 };
  const base = process.env.IVERILOG_BASE;
  execFileSync(
    'iverilog',
    [
      ...(base ? ['-B', base] : []),
      '-g2005',
      '-s',
      'tb',
      '-Ptb.W=' + w,
      ...(flat ? ['-DFLAT'] : []),
      '-o',
      'out.vvp',
      file,
      path('docs/evidence/hdl/hierarchy/tb.v'),
    ],
    opts,
  );
  return execFileSync('vvp', ['out.vvp'], opts).trim().split(/\r?\n/);
}

// The independent behavior is A & ~B. Index 0 of B holds the most significant bit.
function spec(w, logic) {
  const rows = [];
  const binary = (n) => n.toString(2).padStart(w + 1, '0');
  for (let a = 0; a < 2 ** (w + 1); a++)
    for (let b = 0; b < 2 ** (w + 1); b++) {
      const y = a & ~b;
      const inputs = {},
        outputs = {};
      for (let i = 0; i <= w; i++) {
        inputs['A_' + i] = (a >> i) & 1;
        inputs['B_' + i] = (b >> (w - i)) & 1;
        outputs['Y_' + i] = (y >> i) & 1;
      }
      assert.deepEqual(evaluateLogic(logic, inputs), outputs);
      rows.push([a, b, y].map(binary).join(' '));
    }
  return rows;
}
const run = (...args) =>
  execFileSync(process.execPath, [script, ...args], {
    encoding: 'utf8',
    stdio: 'pipe',
    timeout: 30000,
  });
function temp(t) {
  const work = mkdtempSync(join(tmpdir(), 'hdl-hierarchy-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  return work;
}
for (const w of [2, 3])
  test('hierarchy W=' + w + ' maps to two editable diagrams and four packed exports', (t) => {
    const work = temp(t);
    const original = parse(source, { W: w });
    const rows = spec(w, original.logic);
    const external = process.env.SCHEMATIC_TEST_HDL === '1';
    if (external) assert.deepEqual(simulate(work, input, w, false), rows);
    for (const mode of ['gates', 'packages']) {
      const dir = join(work, mode);
      const file = (name) => join(dir, name);
      const data = (name) => JSON.parse(read(file(name + '.json')));
      const result = run(input, dir, top, mode, ...(w === 2 ? [] : ['--param', 'W=' + w]));
      assert.deepEqual(JSON.parse(result), expected(w));
      for (const key of ['logic', 'instances', 'origins', 'buses'])
        assert.deepEqual(data(key), original[key]);
      const { ir, layout } = data('rebuilt.schematic');
      const contract = data('interface');
      assert.equal(layout.parts.length, ir.components.length);
      assert.equal(runERC(ir).valid, true);
      const rebuilt = checkPackage(ir, contract);
      assert.deepEqual(compareLogic(rebuilt.logic, original.logic), expected(w));
      assert.deepEqual(data('pins'), rebuilt.origins);
      for (const [unit, ids] of Object.entries(ir.source.logic_units)) {
        if (ids.length)
          assert.ok(
            rebuilt.origins[unit] && original.origins[ids[0]].instancePath.startsWith('nested.'),
          );
      }
      for (const style of ['assign', 'structural']) {
        const exported = file(style + '.v');
        const parsed = readVector(read(exported));
        assert.deepEqual(compareLogic(original.logic, parsed.logic), expected(w));
        for (const bus of ['A', 'B', 'Y']) assert.deepEqual(parsed.buses[bus], original.buses[bus]);
        assert.equal(data(style + '.map').ports.B_0.name, 'B[0]');
        if (external) assert.deepEqual(simulate(work, exported, w, true), rows);
      }
    }
  });

test('CLI rejects bad overrides, unknown tops, excessive comparison costs and existing destinations', (t) => {
  const work = temp(t);
  const dst = join(work, 'out');
  for (const [args, error] of [
    [['nonsense'], /UNKNOWN_TOP/],
    [[top, '--param', 'W=2', '--param', 'W=3'], /Invalid or repeated --param/],
    [[top, '--param', 'W=-1'], /Invalid or repeated --param/],
    [[top, '--param', 'W=0'], /PARAMETER_RANGE/],
  ]) {
    assert.throws(() => run(input, dst, ...args), error);
    assert.ok(!existsSync(dst));
  }
  assert.throws(
    () => run(input, dst, top, '--param', 'W=8'),
    (error) => {
      assert.equal(error.status, 2);
      assert.deepEqual(JSON.parse(error.stdout), {
        status: 'UNKNOWN',
        checked: 0,
        reason: 'BUDGET_EXCEEDED',
      });
      return true;
    },
  );
  assert.ok(!existsSync(dst));
  run(input, dst, top);
  assert.throws(() => run(input, dst, top), /EEXIST/);
});
