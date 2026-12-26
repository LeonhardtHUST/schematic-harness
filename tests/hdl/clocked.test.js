import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// The first four edges deliberately assert reset twice. In between, hold a
// nonzero count and leave q high so an asynchronous reset will be visible.
const vectors = [
  [1, 1, 1],
  [0, 1, 1],
  [0, 1, 0],
  [1, 1, 1],
];
for (const q of [0, 1])
  for (const reset of [0, 1]) for (const d of [0, 1]) vectors.push([0, q, 0], [reset, d, 0]);

// Reach every state on real edges, with no testbench writes to DUT registers.
for (const en of [0, 1]) {
  for (let q = 0; q < 16; q++) {
    vectors.push([1, 0, 0]);
    for (let n = 0; n < q; n++) vectors.push([0, 0, 1]);
    vectors.push([0, 0, 0], [1, 0, en]);
  }
}
for (let i = 0; i < 16; i++) vectors.push([0, 0, 1]);

function reference() {
  let q, count;
  const dff = new Set(),
    counter = new Set();
  const observe = () => q + ' ' + count.toString(2).padStart(4, '0');
  const rows = vectors.map(([rst, d, en], i) => {
    const before = i === 0 ? undefined : observe();
    if (i !== 0) {
      dff.add([q, rst, d].join());
      counter.add([count, rst, en].join());
    }
    q = rst ? 0 : d;
    count = rst ? 0 : (count + en) % 16;
    return { before, after: observe() };
  });
  return { rows, dff, counter };
}

test('clocked fixtures exercise every binary transition, repeat reset and wrap', () => {
  const { rows, dff, counter } = reference();
  assert.equal(dff.size, 8);
  assert.equal(counter.size, 64);
  assert.deepEqual(
    rows.slice(0, 4).map((r) => r.after),
    ['0 0000', '1 0001', '1 0001', '0 0000'],
  );
  assert.deepEqual(rows.at(-1), { before: '0 1111', after: '0 0000' });
});

function simulate(cwd, dff, counter) {
  const bench = `module tb;
  logic clk, rst, d, en;
  wire q;
  wire [3:0] n;
  dff a(.clk(clk), .rst(rst), .d(d), .q(q));
  counter4 b(.clk(clk), .rst(rst), .en(en), .q(n));
  task tick(input logic [2:0] values);
    begin
      {rst, d, en} = values;
      #1 $write("%b %b ", q, n);
      clk = 1;
      #1 $display("%b %b", q, n);
      clk = 0;
      #1;
    end
  endtask
  initial begin
    clk = 0;
${vectors.map((bits) => "    tick(3'b" + bits.join('') + ');').join('\n')}
    $finish(0);
  end
endmodule
`;
  writeFileSync(join(cwd, 'design.sv'), dff + '\n' + counter);
  writeFileSync(join(cwd, 'tb.sv'), bench);
  const base = process.env.IVERILOG_BASE;
  const opts = { cwd, timeout: 30000, encoding: 'utf8' };
  execFileSync(
    'iverilog',
    [
      ...(base ? ['-B', base] : []),
      '-g2012',
      '-Wall',
      '-s',
      'tb',
      '-o',
      'tb.vvp',
      'design.sv',
      'tb.sv',
    ],
    opts,
  );
  const lines = execFileSync('vvp', ['tb.vvp'], opts).trim().split(/\r?\n/);
  const { rows } = reference();
  assert.equal(lines.length, rows.length);
  for (const [i, line] of lines.entries()) {
    const m = /^([01x] [01x]{4}) ([01x] [01x]{4})$/.exec(line);
    assert.ok(m, line);
    if (i > 0 && m[1] !== rows[i].before) return { edge: i + 1, phase: 'before', observed: m[1] };
    if (m[2] !== rows[i].after) return { edge: i + 1, phase: 'after', observed: m[2] };
  }
}

if (process.env.SCHEMATIC_TEST_HDL === '1')
  test('Icarus checks both always_ff fixtures and isolates three faults at the expected sample', (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'hdl-clocked-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const read = (name) =>
      readFileSync(
        new URL('../../docs/evidence/hdl/clocked/' + name + '.sv', import.meta.url),
        'utf8',
      );
    const d = read('dff'),
      c = read('counter4');
    assert.equal(simulate(dir, d, c), undefined);
    assert.deepEqual(simulate(dir, d.replace("1'b0", "1'b1"), c), {
      edge: 1,
      phase: 'after',
      observed: '1 0000',
    });
    assert.deepEqual(simulate(dir, d, c.replace("4'd1", "4'd0")), {
      edge: 2,
      phase: 'after',
      observed: '1 0000',
    });
    assert.deepEqual(simulate(dir, d.replace('posedge clk', 'posedge clk or posedge rst'), c), {
      edge: 4,
      phase: 'before',
      observed: '0 0001',
    });
  });
