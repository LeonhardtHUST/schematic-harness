import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runERC } from '../../packages/core/erc.js';
import { compareLogic } from '../../packages/equivalence/index.js';
import { readHierarchy } from '../../packages/hdl/read-hierarchy.js';
import { readVector } from '../../packages/hdl/read-vector.js';
import { readVerilog, VerilogError } from '../../packages/hdl/read-verilog.js';
import { evaluateLogic } from '../../packages/logic/index.js';
import { checkPackage } from '../../packages/logic-devices/index.js';

const path = (file) => fileURLToPath(new URL('../../' + file, import.meta.url));
const input = path('docs/evidence/hdl/generate/stripes.v');
const script = path('scripts/hdl-hierarchy.mjs');
const read = (file) => readFileSync(file, 'utf8');
const source = read(input);
const top = 'stripes';
const parse = (text = source, parameters) => readHierarchy(text, { top, parameters });
const expected = (width) => ({ status: 'PASS', checked: 4 ** width });
const span = ({ offset, endOffset }) => source.slice(offset, endOffset);

function reject(text, code) {
  assert.throws(
    () => parse(text),
    (error) => {
      assert.ok(error instanceof VerilogError, error);
      assert.equal(error.code, code, error.message);
      assert.ok(error.line > 0 && error.column > 0 && error.offset >= 0);
      return true;
    },
  );
}

test('generated instances keep their genvar, named ports, source offsets and physical orientation', () => {
  for (const fn of [readVerilog, readVector])
    assert.throws(() => fn(source), { code: 'UNSUPPORTED_TOKEN' });
  const { generate, instances, buses, origins } = parse();
  assert.equal(instances.length, 4);
  assert.equal(generate.length, 3);
  for (const [i, block] of generate.entries()) {
    const path = 'stripes.lanes[' + i + ']';
    assert.equal(block.path, path);
    assert.equal(block.index, i);
    assert.equal(block.ordinal, i);
    assert.equal(block.counter, 'i');
    assert.equal(block.step, 1);
    assert.equal(block.inclusive, false);
    assert.ok(span(block).startsWith('for (i = 0;'));
    const child = instances[i + 1];
    assert.equal(child.path, path + '.u');
    assert.equal(span(child), 'stripe u (.X(A[W-i]), .E(B[i]), .Z(Y[W-i]));');
    const { X, E, Z } = child.connections;
    assert.equal(span(X), '.X(A[W-i])');
    assert.equal(span(E), '.E(B[i])');
    assert.equal(span(Z), '.Z(Y[W-i])');
    for (const [pin, bus, index] of [
      [X, 'A', 3 - i],
      [E, 'B', i],
      [Z, 'Y', 3 - i],
    ]) {
      assert.equal(pin.signal, bus);
      assert.deepEqual(pin.selection, [index]);
      assert.equal(buses[bus].bits[i].index, index);
    }
    const output = origins['Y_' + (3 - i)];
    assert.equal(output.assignment.instancePath, path);
    assert.equal(origins[output.driver].instancePath, child.path);
    assert.equal(span(output.assignment), '.Z(Y[W-i])');
  }
});

const nested = `module stripes #(parameter W=3)(input [0:W-1] A, output [0:W-1] Y);
  genvar i,j;
  generate
    for (i=W-1; i>=0; i=i-1) begin : outer
      wire [i:i] t;
      assign t[i] = A[i];
      for (j=i; j<=i; j=j+1) begin : inner
        inv #(.BIT(j)) u (.X(t),.Y(Y[j]));
      end
    end
  endgenerate
endmodule
module inv #(parameter BIT=0)(input [BIT:BIT] X,output Y);
  not p(Y,X[BIT]);
endmodule`;

test('nested and decrementing loops isolate wires and specialize child ranges', () => {
  const { instances, generate, buses, logic } = parse(nested);
  assert.equal(generate.length, 6);
  assert.equal(new Set(generate.filter((b) => b.counter === 'i').map((b) => b.signals.t)).size, 3);
  for (const [ordinal, index] of [2, 1, 0].entries()) {
    const outer = generate[ordinal * 2];
    assert.equal(outer.path, 'stripes.outer[' + index + ']');
    assert.equal(outer.ordinal, ordinal);
    assert.equal(outer.step, -1);
    assert.equal(buses[outer.signals.t].left, index);
    const child = instances[ordinal + 1];
    assert.equal(child.path, outer.path + '.inner[' + index + '].u');
    assert.deepEqual(child.parameters, { BIT: index });
    assert.equal(buses[child.signals.X].left, index);
  }
  assert.deepEqual(evaluateLogic(logic, { A_0: 0, A_1: 0, A_2: 1 }), { Y_0: 1, Y_1: 1, Y_2: 0 });
});

test('sibling scopes can reuse inactive genvars, private wires and primitive names', () => {
  const text = `module stripes(input [1:0] A,output [1:0] Y);
    wire [1:0] P;
    genvar i;
    generate
      for(i=1;i>0;i=i-1) begin : hi
        wire tmp;
        not x(tmp,A[i]);
        assign P[i]=tmp;
      end
      for(i=0;i<=0;i=i+1) begin : lo
        wire tmp;
        not x(tmp,A[i]);
        assign P[i]=tmp;
      end
    endgenerate
    assign Y = ~P;
  endmodule`;
  const { generate, logic } = parse(text);
  assert.deepEqual(
    generate.map((b) => b.path),
    ['stripes.hi[1]', 'stripes.lo[0]'],
  );
  assert.notEqual(generate[0].signals.tmp, generate[1].signals.tmp);
  assert.deepEqual(evaluateLogic(logic, { A_0: 0, A_1: 1 }), { Y_0: 0, Y_1: 1 });
  reject(text.replace('~P', '~tmp'), 'IMPLICIT_NET');
  reject(text.replace('~P', '~P[i]'), 'INVALID_PARAMETER');
  reject(text.replace('begin : lo', 'begin : hi'), 'DUPLICATE_NAME');
});

test('generate rejects empty, ill-scoped, malformed, non-unit and unbounded loops before flattening', () => {
  for (const [before, after, code] of [
    ['genvar i;', '', 'INVALID_GENVAR'],
    ['genvar i;', 'genvar i,i;', 'DUPLICATE_NAME'],
    ['i < W', 'i < 0', 'EMPTY_GENERATE'],
    ['i < W', 'i < 65535', 'HIERARCHY_LIMIT'],
    ['i < W', 'i <= W', 'INDEX_RANGE'],
    ['i < W', 'i < i', 'INVALID_PARAMETER'],
    ['i < W', 'i == W', 'GENERATE_CONDITION'],
    ['i < W', 'i > W', 'GENERATE_STEP'],
    ['i < W', '0 < W', 'SYNTAX'],
    ['i = i + 1', 'i = i + 0', 'GENERATE_STEP'],
    ['i = i + 1', 'i = i - 1', 'GENERATE_STEP'],
    ['i = i + 1', 'i = i + 2', 'GENERATE_STEP'],
    ['i = i + 1', 'i = W + 1', 'SYNTAX'],
    ['i = i + 1', 'j = i + 1', 'SYNTAX'],
    ['begin : lanes', 'begin', 'SYNTAX'],
    ['begin : lanes', 'begin : Y', 'DUPLICATE_NAME'],
    ['.E(B[i])', '.E(B[i+1])', 'INDEX_RANGE'],
    ['.Z(Y[W-i])', '.Z(Y[1])', 'MULTIPLE_DRIVERS'],
    ['.E(B[i])', '.E(B)', 'WIDTH_MISMATCH'],
    ['.E(B[i])', '.E(B[j])', 'INVALID_PARAMETER'],
    ['stripe u (.X(A[W-i]), .E(B[i]), .Z(Y[W-i]));', '', 'EMPTY_GENERATE'],
    ['stripe u', 'wire i; stripe u', 'DUPLICATE_NAME'],
  ])
    reject(source.replace(before, after), code);
  reject(nested.replace('for (j=i', 'for (i=i'), 'INVALID_GENVAR');
  reject(nested.replace('j<=i', 'j<=255'), 'HIERARCHY_LIMIT');
  const wide = source
    .replace('i < W', 'i < 256')
    .replace('stripe u (.X(A[W-i]), .E(B[i]), .Z(Y[W-i]));', 'assign Y[1]=~A[1];');
  reject(
    wide.replace(
      'endgenerate',
      'for(i=0;i<1;i=i+1) begin : extra assign Y[1]=A[1]; end endgenerate',
    ),
    'HIERARCHY_LIMIT',
  );
  assert.throws(() => parse(source.replace('B[i]', 'B[i+1]')), {
    code: 'INDEX_RANGE',
    instancePath: 'stripes.lanes[2]',
  });
});

function temp(t) {
  const work = mkdtempSync(join(tmpdir(), 'hdl-generate-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  return work;
}
function run(...args) {
  return execFileSync(process.execPath, [script, ...args], {
    encoding: 'utf8',
    stdio: 'pipe',
    timeout: 30000,
  });
}

test('generate failure produces no partial artifacts', (t) => {
  const work = temp(t),
    target = join(work, 'out'),
    file = join(work, 'wrong.v');
  writeFileSync(file, source.replace('i < W', 'i < 0'));
  assert.throws(() => run(file, target, top), /EMPTY_GENERATE/);
  assert.equal(existsSync(target), false);
});

function simulate(cwd, file, width, flat = false) {
  const opts = { cwd, encoding: 'utf8', timeout: 30000 };
  const base = process.env.IVERILOG_BASE;
  execFileSync(
    'iverilog',
    [
      ...(base ? ['-B', base] : []),
      '-g2005',
      '-s',
      'tb',
      '-Ptb.W=' + width,
      ...(flat ? ['-DFLAT'] : []),
      '-o',
      'out.vvp',
      file,
      path('docs/evidence/hdl/generate/tb.v'),
    ],
    opts,
  );
  return execFileSync('vvp', ['out.vvp'], opts).trim().split(/\r?\n/);
}

// Independent arithmetic, with B indexed in the opposite direction from A.
function spec(width, logic) {
  const rows = [];
  const binary = (n) => n.toString(2).padStart(width, '0');
  const max = 2 ** width - 1;
  for (let a = 0; a <= max; a++)
    for (let b = 0; b <= max; b++) {
      const y = a | (max - b);
      const ins = {},
        outs = {};
      for (let i = 0; i < width; i++) {
        ins['A_' + (i + 1)] = (a >> i) & 1;
        ins['B_' + (width - 1 - i)] = (b >> i) & 1;
        outs['Y_' + (i + 1)] = (y >> i) & 1;
      }
      assert.deepEqual(evaluateLogic(logic, ins), outs);
      rows.push([a, b, y].map(binary).join(' '));
    }
  return rows;
}

test('inline, region and module genvars have consistent bit order and lexical scope', (t) => {
  const work = temp(t);
  const implicit = source.replace('  generate\n', '').replace('  endgenerate\n', '');
  const inline = implicit.replace('genvar i;', '').replace('for (i', 'for (genvar i');
  const region = source.replace('genvar i;\n  generate', 'generate\n  genvar i;');
  const original = parse();
  const rows = spec(3, original.logic);
  for (const [i, variant] of [implicit, inline, region].entries()) {
    const parsed = parse(variant);
    assert.deepEqual(parsed.logic, original.logic);
    assert.deepEqual(
      parsed.generate.map((b) => b.path),
      original.generate.map((b) => b.path),
    );
    if (process.env.SCHEMATIC_TEST_HDL === '1') {
      const file = join(work, 'variant' + i + '.v');
      writeFileSync(file, variant);
      assert.deepEqual(simulate(work, file, 3), rows);
    }
  }
  reject(inline.replace('endmodule', 'wire [i:0] bad; endmodule'), 'INVALID_PARAMETER');
  reject(source.replace('for (i', 'for (genvar i'), 'INVALID_GENVAR');
  reject(inline.replace('i = i + 1', 'i++'), 'SYNTAX');
});

for (const width of [1, 2, 3, 4])
  test('generate W=' + width + ' checks two editable diagrams and four exports', (t) => {
    const work = temp(t);
    const original = parse(source, { W: width });
    const rows = spec(width, original.logic);
    const external = process.env.SCHEMATIC_TEST_HDL === '1';
    if (external) assert.deepEqual(simulate(work, input, width), rows);
    for (const mode of ['gates', 'packages']) {
      const dir = join(work, mode);
      const data = (name) => JSON.parse(read(join(dir, name + '.json')));
      assert.deepEqual(
        JSON.parse(run(input, dir, top, mode, '--param', 'W=' + width)),
        expected(width),
      );
      for (const key of ['generate', 'instances', 'logic', 'origins', 'buses'])
        assert.deepEqual(data(key), original[key]);
      const { ir, layout } = data('rebuilt.schematic');
      assert.equal(runERC(ir).valid, true);
      assert.equal(layout.parts.length, ir.components.length);
      const rebuilt = checkPackage(ir, data('interface'));
      assert.deepEqual(compareLogic(original.logic, rebuilt.logic), expected(width));
      assert.deepEqual(data('pins'), rebuilt.origins);
      for (const [unit, ids] of Object.entries(ir.source.logic_units))
        for (const id of ids) {
          assert.ok(rebuilt.origins[unit]);
          assert.match(original.origins[id].instancePath, /^stripes\.lanes\[\d+\]\.u$/);
        }
      for (const style of ['assign', 'structural']) {
        const file = join(dir, style + '.v');
        const emitted = readVector(read(file));
        assert.deepEqual(compareLogic(original.logic, emitted.logic), expected(width));
        for (const bus of ['A', 'B', 'Y'])
          assert.deepEqual(original.buses[bus], emitted.buses[bus]);
        if (external) assert.deepEqual(simulate(work, file, width, true), rows);
      }
    }
  });
