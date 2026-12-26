import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { evaluateLogic } from '../../packages/logic/index.js';
import { readHierarchy } from '../../packages/hdl/read-hierarchy.js';
import { readVector } from '../../packages/hdl/read-vector.js';
import { readScalarTokens, tokenizeVerilog } from '../../packages/hdl/read-verilog.js';
import { compareLogic } from '../../packages/equivalence/index.js';
import { checkPackage } from '../../packages/logic-devices/index.js';

const path = (p) => fileURLToPath(new URL('../../' + p, import.meta.url));
const file = path('docs/evidence/hdl/elaboration/choose.v');
const script = path('scripts/hdl-hierarchy.mjs');
const read = (f) => readFileSync(f, 'utf8');
const source = read(file);
const parse = (text = source, parameters) =>
  readHierarchy(text, { top: 'choose', parameters, witness: true });
function tmp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'hdl-branch-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('each branch owns its selected instances, labels and local signals', () => {
  const a = parse(),
    b = parse(source, { MODE: 1 });
  assert.equal(a.instances.length, 3);
  assert.equal(b.instances.length, 1);
  for (const i of [0, 1]) {
    const scope = 'choose.lanes[' + i + '].';
    const then = a.generate[2 * i + 1],
      other = b.generate[2 * i + 1];
    assert.equal(then.path, scope + 'combine');
    assert.equal(other.path, scope + 'invert');
    assert.equal(then.selected, 'then');
    assert.equal(other.selected, 'else');
    assert.deepEqual(other.condition, { left: 1, right: 0, operator: '==' });
    const child = a.instances[i + 1];
    assert.equal(child.path, then.path + '.u');
    assert.equal(child.parameters.N, i);
    assert.deepEqual(child.connections.a.selection, [2 - i]);
    assert.deepEqual(child.connections.b.selection, [i]);
    assert.deepEqual(child.connections.z.selection, [2 - i]);
    assert.equal(b.origins['Y_' + (2 - i)].assignment.instancePath, other.path);
    assert.ok(source.slice(then.offset, then.endOffset).startsWith('if (MODE == 0)'));
  }
  assert.notEqual(b.generate[1].signals.t, b.generate[3].signals.t);
  assert.equal(
    parse(source.replace(': invert', ': combine'), { MODE: 1 }).generate[1].path,
    'choose.lanes[0].combine',
  );
  assert.equal(readHierarchy(source, { top: 'choose' }).witness, undefined);
});

const standalone = `module choose #(parameter P=1)(input a,output y);
 if(P == 1) begin : selected
   inv u(.x(a),.z(y));
 end else begin : spare
   missing u(.x(a),.z(y));
 end
endmodule
module inv(input x,output z); assign z=~x; endmodule`;

test('unselected branches are parsed without resolving modules, widths or parameter values', () => {
  const a = parse(standalone);
  assert.equal(a.instances[1].path, 'choose.selected.u');
  assert.equal(a.instances[1].connections.x.signal, 'a');
  assert.deepEqual(a.instances[1].connections.x.selection, []);
  assert.throws(() => parse(standalone, { P: 0 }), { code: 'UNKNOWN_MODULE' });
  const outOfRange = standalone.replace(
    'missing u(.x(a),.z(y));',
    "wire [1:0] b; assign b=2'b01; assign y=b[2];",
  );
  assert.deepEqual(parse(outOfRange).logic, a.logic);
  assert.throws(() => parse(outOfRange, { P: 0 }), {
    code: 'INDEX_RANGE',
    instancePath: 'choose.spare',
  });
  const underflow = outOfRange.replace('b[2]', 'b[P-1]');
  assert.deepEqual(parse(underflow).logic, a.logic);
  assert.throws(() => parse(underflow, { P: 0 }), { code: 'PARAMETER_RANGE' });
  assert.throws(() => parse(standalone.replace('missing u(.x(a),.z(y));', 'assign y=a & ;')), {
    code: 'SYNTAX',
  });
  assert.throws(() => parse(standalone.replace('missing u(.x(a),.z(y));', 'assign y=implicit;')), {
    code: 'IMPLICIT_NET',
  });
});

test('constant tests are lexical, support all six comparisons and only evaluate once per loop iteration', () => {
  for (const condition of ['P', 'P+1', 'P!=0', 'P<2', 'P<=1', 'P>0', 'P>=1', 'P==1'])
    assert.deepEqual(
      evaluateLogic(parse(standalone.replace('P == 1', condition)).logic, { a: 1 }),
      { y: 0 },
    );
  const mixed = parse(source.replace('MODE == 0', 'i == MODE'));
  assert.deepEqual(
    mixed.generate.filter((x) => x.condition).map((x) => x.selected),
    ['then', 'else'],
  );
  const noElse = `module choose(input a,output y);
    if (0) begin : skipped assign y=a; end
    if (1) begin : active assign y=~a; end
    endmodule`;
  assert.deepEqual(
    parse(noElse).generate.map((x) => x.path),
    ['choose.active'],
  );
  assert.deepEqual(evaluateLogic(parse(noElse).logic, { a: 1 }), { y: 0 });
  for (const bad of ['P = 1', 'P = = 1', 'P && 1', 'P != 1 == 1', 'a'])
    assert.throws(() => parse(standalone.replace('P == 1', bad)));
  assert.throws(() => parse(standalone.replace('begin : spare', 'begin')), { code: 'SYNTAX' });
  assert.throws(() => parse(standalone.replace('begin : spare', 'begin : a')), {
    code: 'DUPLICATE_NAME',
  });
  assert.throws(() => parse(noElse.replace(': active', ': skipped')), { code: 'DUPLICATE_NAME' });
  assert.throws(() => parse(noElse.replace('assign y=a;', '')), { code: 'EMPTY_GENERATE' });
  assert.throws(() => tokenizeVerilog('!=', { hierarchy: true }), { code: 'UNSUPPORTED_TOKEN' });
});

test('nested branch and loop scopes consume a single expansion budget and restore wire names', () => {
  const early = `module choose(input a,output y);
  if (1) begin : first wire t; assign t=a; end
  wire t;
  assign t=~a;
  assign y=t;
  endmodule`;
  const parsed = parse(early);
  assert.notEqual(parsed.generate[0].signals.t, parsed.instances[0].signals.t);
  assert.deepEqual(evaluateLogic(parsed.logic, { a: 0 }), { y: 1 });
  assert.throws(() => parse(source, { W: 129 }), { code: 'HIERARCHY_LIMIT' });
  const deep =
    'module choose(input a, output y);' +
    Array.from({ length: 33 }, (_, i) => 'if(1) begin : a' + i + ' ').join('') +
    'assign y=a; ' +
    'end '.repeat(33) +
    'endmodule';
  assert.throws(() => parse(deep), { code: 'HIERARCHY_LIMIT' });
});

function simulate(cwd, pathToModule, width, mode, flat) {
  const options = { cwd, encoding: 'utf8', timeout: 30000 };
  const base = process.env.IVERILOG_BASE;
  execFileSync(
    'iverilog',
    [
      ...(base ? ['-B', base] : []),
      '-g2005',
      '-s',
      'tb',
      '-Ptb.W=' + width,
      '-Ptb.MODE=' + mode,
      ...(flat ? ['-DFLAT'] : []),
      '-o',
      'out.vvp',
      pathToModule,
      path('docs/evidence/hdl/elaboration/tb.v'),
    ],
    options,
  );
  return execFileSync('vvp', ['out.vvp'], options).trim().split(/\r?\n/);
}

for (const W of [1, 2, 3])
  for (const MODE of [0, 1])
    test(
      'W=' +
        W +
        ' MODE=' +
        MODE +
        ' preserves the selected operation through both diagram mappings and actual exports',
      (t) => {
        const cwd = tmp(t);
        const parsed = parse(source, { W, MODE });
        const expected = { status: 'PASS', checked: 4 ** W };
        const rows = [];
        const max = 2 ** W - 1;
        const binary = (n) => n.toString(2).padStart(W, '0');
        for (let a = 0; a <= max; a++)
          for (let b = 0; b <= max; b++) {
            const value = max - (MODE ? a & b : a | b);
            const ins = {},
              out = {};
            for (let i = 0; i < W; i++) {
              ins['A_' + (W - i)] = Number(binary(a)[i]);
              ins['B_' + i] = Number(binary(b)[i]);
              out['Y_' + (W - i)] = Number(binary(value)[i]);
            }
            assert.deepEqual(evaluateLogic(parsed.logic, ins), out);
            rows.push([a, b, value].map(binary).join(' '));
          }
        const external = process.env.SCHEMATIC_TEST_HDL === '1';
        if (external) assert.deepEqual(simulate(cwd, file, W, MODE, false), rows);
        for (const mapping of ['gates', 'packages']) {
          const dir = join(cwd, mapping);
          const output = execFileSync(
            process.execPath,
            [
              script,
              file,
              dir,
              'choose',
              mapping,
              '--witness',
              '--param',
              'W=' + W,
              '--param',
              'MODE=' + MODE,
            ],
            { encoding: 'utf8', timeout: 30000 },
          );
          assert.deepEqual(JSON.parse(output), expected);
          const get = (name) => JSON.parse(read(join(dir, name + '.json')));
          const witness = get('elaboration');
          assert.deepEqual(witness, parsed.witness);
          assert.equal(witness.source, source);
          assert.deepEqual(readVector(witness.flat.join(' ')).logic, get('logic'));
          assert.deepEqual(
            readScalarTokens(tokenizeVerilog(witness.scalar.join(' '))).logic,
            get('logic'),
          );
          const rebuilt = checkPackage(get('rebuilt.schematic').ir, get('interface'));
          assert.deepEqual(compareLogic(parsed.logic, rebuilt.logic), expected);
          for (const style of ['assign', 'structural']) {
            const actual = join(dir, style + '.v');
            assert.deepEqual(compareLogic(parsed.logic, readVector(read(actual)).logic), expected);
            if (external) assert.deepEqual(simulate(cwd, actual, W, MODE, true), rows);
          }
        }
      },
    );

test('a malformed conditional leaves no partial witness', (t) => {
  const work = tmp(t);
  const bad = join(work, 'broken.v'),
    out = join(work, 'out');
  writeFileSync(bad, source.replace('MODE == 0', 'MODE=0'));
  assert.throws(
    () =>
      execFileSync(process.execPath, [script, bad, out, 'choose', '--witness'], { stdio: 'pipe' }),
    /GENERATE_CONDITION/,
  );
  assert.equal(existsSync(out), false);
});
