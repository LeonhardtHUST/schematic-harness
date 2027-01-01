import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { rotatedFixture, selectedFixture } from '../../formal/lean/nested/pipeline.mjs';
import { checkSequentialDiagram } from '../../packages/hdl/sequential-diagram.js';
import { emitRegisterBank } from '../../packages/hdl/sequential-registers.js';

const read = (file) =>
  readFileSync(new URL('../../docs/evidence/hdl/' + file, import.meta.url), 'utf8');

// Change the data, including the selector, while the clock remains high.
// Clear the first burst asynchronously before the next falling edge.
const samples = [
  [0, 0, 0],
  [0, 1, 255],
  [1, 1, 255],
];
function pulse(word) {
  samples.push([1, 0, word], [1, 1, word], [1, 1, word ^ 255]);
}
for (let i = 0; i < 4; i++) pulse(0x30);
samples.push([0, 1, 0]);
// Odd stride covers all words and changes the selector between rises.
for (let i = 0; i < 256; i++) pulse((i * 73) % 256);
for (let i = 0; i < 4; i++) pulse(0);

function trace(lanes) {
  let state = [0, 0, 0, 0];
  return samples.map(([reset, clk, data], index) => {
    if (!reset) state.fill(0);
    else if (clk && !samples[index - 1][1]) {
      // Ascending d[0:7] reads the old stage MSB first. The selector is
      // always a bit of the current top-level data[7:0].
      state = state.map((q, i) => {
        const d = i ? state[i - 1] : data;
        let word = 0;
        for (const lane of lanes) {
          const pos =
            typeof lane === 'number' ? lane : data & (1 << lane.select) ? lane.yes : lane.no;
          word = (word << 1) | ((d >> (7 - pos)) & 1);
        }
        return q ^ word;
      });
    }
    return [...state, state[3]].map((n) => n.toString(2).padStart(8, '0')).join('');
  });
}

function simulate(cwd, files, source) {
  const { readback, bank } = checkSequentialDiagram(
    JSON.parse(files['sequential.json']),
    JSON.parse(files['diagram.json']),
  );
  assert.equal(bank.components.length, 16);
  const pins = bank.components.flatMap(({ id }) => ['pcb.' + id + '.q1', 'pcb.' + id + '.q2']);
  const stimulus = samples.map(
    ([reset, clk, data]) => `#1 data=${data}; rst_n=${reset}; #1 clk=${clk}; #1 show();`,
  );
  const sv = `${source}
${read('registers/SN74HC74N.sv')}
${emitRegisterBank(readback, bank).replace('module tower(', 'module wired(')}
module tb;
  logic clk, rst_n;
  logic [7:0] data;
  wire [7:0] out, pins;
  tower #(.W(8)) dut(.*);
  wired pcb(.out(pins), .*);
  task show;
    $display("%b %b", {dut.lo.a.q,dut.lo.b.q,dut.hi.a.q,dut.hi.b.q,out}, {${pins.join(',')},pins});
  endtask
  initial begin
    clk=0; rst_n=1;
    ${stimulus.join('\n    ')}
  end
endmodule`;
  writeFileSync(join(cwd, 'tb.sv'), sv);
  const options = { cwd, encoding: 'utf8', timeout: 30000 };
  const base = process.env.IVERILOG_BASE;
  execFileSync(
    'iverilog',
    [...(base ? ['-B', base] : []), '-g2012', '-s', 'tb', '-o', 'sim', 'tb.sv'],
    options,
  );
  return execFileSync('vvp', ['sim'], options).trim().split(/\r?\n/);
}

for (const [name, fixture, differences] of [
  ['rotated', rotatedFixture, 530],
  ['selected', selectedFixture, 386],
]) {
  test(
    'Icarus checks all Q pins and outputs against the ' + name + ' lane request',
    {
      skip: process.env.SCHEMATIC_TEST_HDL !== '1',
    },
    (t) => {
      const cwd = mkdtempSync(join(tmpdir(), 'tower-lanes-'));
      t.after(() => rmSync(cwd, { recursive: true, force: true }));
      const { lanes } = JSON.parse(read('nested/' + name + '8.lanes.json'));
      const { files } = fixture();
      const source = files['source.sv'];
      const actual = simulate(cwd, files, source);
      const expected = trace(lanes);
      assert.equal(actual.length, expected.length);
      for (const [i, value] of expected.entries())
        assert.equal(actual[i], value + ' ' + value, 'sample ' + i);

      // Change only the source. The original packages must still follow the request.
      const mutant =
        name === 'rotated' ? read('nested/tower.sv') : source.replace('sel[5]', 'sel[6]');
      const wrong = trace(
        name === 'rotated' ? [0, 1, 2, 3, 4, 5, 6, 7] : lanes.with(1, { ...lanes[1], select: 6 }),
      );
      const altered = simulate(cwd, files, mutant);
      assert.equal(altered.length, expected.length);
      for (const [i, value] of wrong.entries())
        assert.equal(altered[i], value + ' ' + expected[i], 'mutant sample ' + i);
      const differs = (row, i) => row.slice(-8) !== expected[i].slice(-8);
      assert.equal(
        wrong.findIndex((row, i) => row !== expected[i]),
        4,
      ); // first rise after release
      assert.equal(wrong.findIndex(differs), 13); // fourth rise
      assert.equal(wrong.filter(differs).length, differences);
    },
  );
}
