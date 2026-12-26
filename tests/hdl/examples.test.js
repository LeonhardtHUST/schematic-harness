import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runERC } from '../../packages/core/erc.js';
import { compareLogic } from '../../packages/equivalence/index.js';
import { readVerilog } from '../../packages/hdl/read-verilog.js';
import { readYosys } from '../../packages/hdl/read-yosys.js';
import { evaluateLogic } from '../../packages/logic/index.js';
import { checkPackage } from '../../packages/logic-devices/index.js';
import { createOperations } from '../../packages/protocol/operations.js';

// Independent specifications, with both inputs and outputs listed low bit first.
// Named connections deliberately avoid depending on the order of exported ports.
const cases = {
  half: [['A', 'B'], ['SUM', 'COUT'], (n) => (n & 1) + (n >> 1)],
  mux: [['D0', 'D1', 'S'], ['Y'], (n) => (n & 4 ? n >> 1 : n) & 1],
  mixed: [['A', 'B', 'C'], ['Y', 'Z'], (n) => [0, 2, 3, 2, 2, 2, 2, 2][n]],
  add4: [
    ['A0', 'A1', 'A2', 'A3', 'B0', 'B1', 'B2', 'B3', 'CIN'],
    ['S0', 'S1', 'S2', 'S3', 'COUT'],
    (n) => (n & 15) + ((n >> 4) & 15) + (n >> 8),
  ],
  decode3: [['A0', 'A1', 'A2'], ['Y0', 'Y1', 'Y2', 'Y3', 'Y4', 'Y5', 'Y6', 'Y7'], (n) => 1 << n],
};
const bits = (names, n) => Object.fromEntries(names.map((name, i) => [name, (n >> i) & 1]));
function fixture(name) {
  return readFileSync(
    new URL(`../../docs/evidence/hdl/examples/${name}.v`, import.meta.url),
    'utf8',
  );
}

async function roundtrip(name) {
  const [inputs, outputs, spec] = cases[name];
  const count = 2 ** inputs.length;
  const pass = { status: 'PASS', checked: count };
  const { operate } = createOperations({});
  const source = fixture(name);
  const emitted = [];
  for (const mode of ['packages', 'gates']) {
    const imported = await operate({ action: 'import_verilog', options: { source, mode } });
    assert.ok(imported.ok, imported.error?.message);
    const { ir, contract, logic, comparison, source_execution } = imported.data;
    assert.equal(source_execution, 'not-executed');
    assert.deepEqual(comparison, pass);
    const device = mode === 'packages' ? 'independently_powered_ic' : 'logic_gate';
    assert.ok(ir.components.length && ir.components.every((part) => part.device_class === device));
    assert.equal(runERC(ir).valid, true);
    const extracted = checkPackage(ir, contract).logic;
    assert.deepEqual(compareLogic(logic, extracted), pass);
    for (let n = 0; n < count; n++)
      assert.deepEqual(
        evaluateLogic(extracted, bits(inputs, n)),
        bits(outputs, spec(n)),
        `${name} ${mode} input ${n}`,
      );
    for (const style of ['assign', 'structural']) {
      const result = await operate({ action: 'verilog', ir, options: { contract, style } });
      assert.ok(result.ok, result.error?.message);
      assert.equal(result.data.source_execution, 'not-executed');
      assert.deepEqual(result.data.logic, extracted);
      const text = result.data.source;
      const readback = readVerilog(text).logic;
      assert.equal(readback.module, name);
      assert.deepEqual(compareLogic(logic, readback), pass);
      emitted.push({ mode, style, text, logic });
    }
  }
  return emitted;
}

for (const name of Object.keys(cases))
  test(`${name} matches its specification through both schematic mappings and both Verilog styles`, async () => {
    await roundtrip(name);
  });

test('import rejects extra execution options, unrelated IR and undeclared nets with a source location', async () => {
  const { operate } = createOperations({});
  const action = 'import_verilog';
  const options = { source: fixture('half'), mode: 'packages' };
  for (const request of [
    { action, options: { ...options, execute: true } },
    { action, options, ir: {} },
    { action, options: { ...options, mode: 'unsupported' } },
  ]) {
    const result = await operate(request);
    assert.equal(result.error.code, 'INVALID_REQUEST');
    assert.equal(result.data, undefined);
  }
  const source = options.source.replace('A ^ B', 'A ^ P');
  const result = await operate({ action, options: { ...options, source } });
  assert.equal(result.error.code, 'VERILOG_INVALID');
  assert.deepEqual(result.error.details, {
    reason: 'IMPLICIT_NET',
    line: 2,
    column: 20,
    offset: source.indexOf('P'),
  });
  assert.equal(result.data, undefined);
});

// Developer-only external checks. Compile only known fixtures and their exports.
function simulate(cwd, name, file) {
  const [inputs, outputs, spec] = cases[name];
  const count = 2 ** inputs.length;
  const connections = [...inputs, ...outputs].map((p) => `.${p}(${p})`).join(', ');
  const concat = (names) => '{' + [...names].reverse().join(', ') + '}';
  writeFileSync(
    join(cwd, 'tb.v'),
    `module tb;
  reg ${inputs.join(', ')};
  wire ${outputs.join(', ')};
  integer i;
  ${name} dut (${connections});
  initial begin
    for (i = 0; i < ${count}; i = i + 1) begin
      ${concat(inputs)} = i[${inputs.length - 1}:0];
      #1;
      $display("%b %b", ${concat(inputs)}, ${concat(outputs)});
    end
  end
endmodule
`,
  );
  const options = { cwd, timeout: 30000, encoding: 'utf8' };
  const base = process.env.IVERILOG_BASE;
  execFileSync(
    'iverilog',
    [...(base ? ['-B', base] : []), '-g2005', '-s', 'tb', '-o', 'output.vvp', file, 'tb.v'],
    options,
  );
  const actual = execFileSync('vvp', ['output.vvp'], options).trim().split(/\r?\n/);
  const binary = (n, names) => n.toString(2).padStart(names.length, '0');
  assert.deepEqual(
    actual,
    Array.from({ length: count }, (_, n) => binary(n, inputs) + ' ' + binary(spec(n), outputs)),
    file,
  );
}

if (process.env.SCHEMATIC_TEST_HDL === '1')
  test('Icarus checks originals and exports, Yosys independently reads all twenty exports', async (t) => {
    const cwd = mkdtempSync(join(tmpdir(), 'hdl-examples-'));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const batch = [];
    const exports = [];
    for (const name of Object.keys(cases)) {
      writeFileSync(join(cwd, name + '.v'), fixture(name));
      simulate(cwd, name, name + '.v');
      for (const { mode, style, text, logic } of await roundtrip(name)) {
        const file = [name, mode, style].join('-');
        writeFileSync(join(cwd, file + '.v'), text);
        simulate(cwd, name, file + '.v');
        batch.push(
          `read_verilog -noautowire ${file}.v; hierarchy -check -top ${name}; check -assert; write_json ${file}.json; design -reset`,
        );
        exports.push({ file, logic });
      }
    }
    execFileSync(process.env.YOSYS || 'yowasp-yosys', ['-qp', batch.join('; ')], {
      cwd,
      timeout: 90000,
    });
    for (const { file, logic } of exports) {
      const netlist = readYosys(JSON.parse(readFileSync(join(cwd, file + '.json')))).logic;
      assert.equal(netlist.module, logic.module);
      assert.deepEqual(
        compareLogic(logic, netlist),
        { status: 'PASS', checked: 2 ** cases[logic.module][0].length },
        file,
      );
    }
  });
