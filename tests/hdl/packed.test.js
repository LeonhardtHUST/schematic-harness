import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { emitVerilog } from '../../packages/hdl/index.js';
import { readVector } from '../../packages/hdl/read-vector.js';
import { compareLogic } from '../../packages/equivalence/index.js';

const path = (file) => fileURLToPath(new URL('../../' + file, import.meta.url));
const input = path('docs/evidence/hdl/vector/lanes.v');
const read = (file) => readFileSync(file, 'utf8');
const data = (file) => JSON.parse(read(file));
const original = readVector(read(input));

test('packed source map cannot omit a port, change indices or inject identifiers', () => {
  for (const mutate of [
    (b) => delete b.A,
    (b) => b.A.bits.reverse(),
    (b) => (b.A.bits[0].name = 'B_0'),
    (b) => (b.A.direction = 'output'),
    (b) => (b.A.left = -1),
    (b) => (b['Z); endmodule'] = b.A),
  ]) {
    const buses = structuredClone(original.buses);
    mutate(buses);
    assert.throws(() => emitVerilog(original.logic, { buses }), /port|packed/);
  }
  const { logic, buses } = readVector(
    'module m(input [1:0] G1,input C,output Y); assign Y=G1[0]&G1[1]|C;endmodule',
  );
  const first = logic.nodes[0];
  for (const n of logic.nodes) n.args = n.args.map((a) => (a === first.id ? 'G1' : a));
  first.id = 'G1';
  const emitted = emitVerilog(logic, { buses });
  assert.match(emitted.source, /wire G1_2;/);
  assert.equal(compareLogic(logic, readVector(emitted.source).logic).status, 'PASS');
});

function simulate(cwd, dut) {
  copyFileSync(dut, join(cwd, 'dut.v'));
  const base = process.env.IVERILOG_BASE;
  const opts = { cwd, encoding: 'utf8', timeout: 30000 };
  execFileSync(
    'iverilog',
    [...(base ? ['-B', base] : []), '-g2005', '-s', 'tb', '-o', 'out.vvp', 'dut.v', 'tb.v'],
    opts,
  );
  const rows = execFileSync('vvp', ['out.vvp'], opts).trim().split(/\r?\n/);
  assert.equal(rows.length, 256);
  assert.ok(rows.every((line) => /^[01]{8} [01]{4}$/.test(line)));
  return rows;
}

for (const mode of ['gates', 'packages'])
  test('CLI ' + mode + ' round trip restores packed directions and bit locations', (t) => {
    const cwd = mkdtempSync(join(tmpdir(), 'hdl-packed-'));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const out = join(cwd, 'rebuilt');
    const run = (cmd, ...args) =>
      execFileSync(process.execPath, [path('scripts/hdl-' + cmd + '.mjs'), ...args], {
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: 30000,
      });
    run('import', input, out, mode, '--vector');
    assert.deepEqual(data(join(out, 'buses.json')), original.buses);
    const exportProject = (dir, source) =>
      run(
        'export',
        join(out, 'rebuilt.schematic.json'),
        join(out, 'interface.json'),
        dir,
        '--vector-source',
        source,
      );
    const output = join(cwd, 'out');
    exportProject(output, input);
    copyFileSync(path('docs/evidence/hdl/vector/tb.v'), join(cwd, 'tb.v'));
    const expected = process.env.SCHEMATIC_TEST_HDL === '1' && simulate(cwd, input);
    for (const style of ['assign', 'structural']) {
      const file = join(output, style + '.v');
      const { ports } = data(join(output, style + '.map.json'));
      assert.deepEqual(ports.B_0, { line: 3, name: 'B[0]' });
      assert.equal(ports.Y_4.name, 'Y[4]');
      const text = read(file);
      assert.match(text.split('\n')[ports.Y_4.driverLine - 1], /assign Y\[4\] =/);
      const rebuilt = readVector(text);
      for (const id of ['A', 'B', 'Y']) assert.deepEqual(rebuilt.buses[id], original.buses[id]);
      assert.deepEqual(compareLogic(rebuilt.logic, original.logic), {
        status: 'PASS',
        checked: 256,
      });
      if (expected) assert.deepEqual(simulate(cwd, file), expected);
    }
    const stale = join(cwd, 'swapped.v');
    writeFileSync(stale, read(input).replace('[0:3] B', '[3:0] B'));
    const rejected = join(cwd, 'rejected');
    assert.throws(() => exportProject(rejected, stale), /Vector source mismatch.*FAIL/);
    assert.ok(!existsSync(rejected));
  });
