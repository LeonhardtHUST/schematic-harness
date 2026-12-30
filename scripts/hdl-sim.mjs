// Developer-only check for a trusted generated adder.v. Do not run on uploads.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Named connections and independent arithmetic avoid sharing the exporter's
// port order, its device models, or its evaluation code.
const bench = `module tb;
  reg A, B, CIN;
  wire SUM, COUT;
  integer i;
  adder dut (.A(A), .B(B), .CIN(CIN), .SUM(SUM), .COUT(COUT));
  initial begin
    for (i = 0; i < 8; i = i + 1) begin
      {A, B, CIN} = i[2:0];
      #1;
      $display("%b%b%b %b%b", A, B, CIN, SUM, COUT);
    end
  end
endmodule
`;

export function readSimulation(log) {
  const lines = log.replace(/\r?\n$/, '').split(/\r?\n/);
  if (lines.length !== 8) throw Error('Expected exactly eight simulation results');
  const failures = [];
  for (const [i, line] of lines.entries()) {
    const bits = i.toString(2).padStart(3, '0');
    // X or Z on an expected failing vector is still an invalid observation.
    if (!/^[01]{3} [01]{2}$/.test(line) || !line.startsWith(bits))
      throw Error('Unexpected vector: ' + line);
    const n = (i >> 2) + ((i >> 1) & 1) + (i & 1);
    if (line.slice(4) !== `${n % 2}${Math.floor(n / 2)}`) failures.push(bits);
  }
  return { vectors: lines.length, failures };
}

function simulate(file) {
  const source = readFileSync(file);
  const cwd = mkdtempSync(join(tmpdir(), 'hdl-sim-'));
  try {
    writeFileSync(join(cwd, 'adder.v'), source);
    writeFileSync(join(cwd, 'tb.v'), bench);
    const options = { cwd, timeout: 30_000, encoding: 'utf8' };
    const base = process.env.IVERILOG_BASE;
    const args = base ? ['-B', base] : [];
    args.push('-g2005', '-Wall', '-s', 'tb', '-o', 'test.vvp', 'adder.v', 'tb.v');
    execFileSync('iverilog', args, options);
    return {
      source: createHash('sha256').update(source).digest('hex'),
      ...readSimulation(execFileSync('vvp', ['test.vvp'], options)),
    };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 3) throw Error('Usage: node scripts/hdl-sim.mjs adder.v');
    const result = simulate(process.argv[2]);
    console.log(JSON.stringify(result));
    if (result.failures.length) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
