import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readSequential, emitSequential } from '../../packages/hdl/sequential.js';
import { emitRegisterBank } from '../../packages/hdl/sequential-registers.js';
import { checkRegisters, mapRegisters } from '../../packages/logic-devices/registers.js';
import { compareSequentialVectors } from '../../packages/equivalence/sequential-vector.js';
import { runVectorTrace } from '../../packages/logic/sequential-vector.js';

const file = (name) => fileURLToPath(new URL('../../' + name, import.meta.url));
const cli = file('scripts/hdl-sequential.mjs');
const fixture = file('docs/evidence/hdl/registers/capture.sv');
const model = file('docs/evidence/hdl/registers/SN74HC74N.sv');
const source = readFileSync(fixture, 'utf8');
const parse = (text, parameters) => readSequential(text, { vector: true, parameters });
const word = (w, n) => n.toString(2).padStart(w, '0');
function temp(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'hdl-reg-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  return cwd;
}
function generate(cwd, W) {
  const out = join(cwd, 'W' + W);
  const result = JSON.parse(
    execFileSync(
      process.execPath,
      [cli, fixture, out, '--vector', '--param', 'W=' + W, '--registers'],
      { cwd, encoding: 'utf8' },
    ),
  );
  const read = (name) => readFileSync(join(out, name), 'utf8');
  const json = (name) => JSON.parse(read(name + '.json'));
  return { out, result, read, json };
}

test('named width overrides bind dependent ranges, data slices, reset fills and original locations', () => {
  assert.deepEqual(parse(source).parameters, { W: 3, HI: 4 });
  for (const W of [1, 3, 8, 16]) {
    const { ir, origins, parameters } = parse(source, { W });
    assert.deepEqual(parameters, { W, HI: W + 1 });
    assert.equal(ir.state[0].left, W - 1);
    assert.equal(ir.state[2].left, W + 3);
    assert.deepEqual(
      ir.ports[3].bits.map((b) => b.index),
      Array.from({ length: W }, (_, i) => 2 + i),
    );
    assert.deepEqual(
      ir.core.registers.map((r) => r.reset),
      [...Array(W + 1).fill(0), ...Array(W).fill(1)],
    );
    const { offset, endOffset } = origins[ir.core.registers[0].next].assignment;
    assert.match(source.slice(offset, endOffset), /q <= en \? stage : q/);
    const emitted = emitSequential(ir);
    assert.doesNotMatch(emitted, /parameter/);
    const again = parse(emitted);
    assert.equal(again.parameters, undefined);
    assert.equal(compareSequentialVectors(ir, again.ir).status, 'PASS');
    const sliced = parse(source.replace('? stage : q', '? stage[W+3:4] : q'), { W });
    assert.equal(compareSequentialVectors(ir, sliced.ir).status, 'PASS');
  }
  const sample = source.replace('tag <= en', 'tag <= data[HI-1]');
  const { ir } = parse(sample, { W: 3 });
  const trace = {
    initial: { q: '000', stage: '000', tag: 0 },
    events: [{ event: 'edge', inputs: { rst_n: 1, en: 0, data: '010' } }],
  };
  assert.equal(runVectorTrace(ir, trace)[0].outputs.tag, 1);
});

test('parameter subset rejects unresolved, contradictory and over-budget specializations', () => {
  for (const [before, after, re] of [
    ['W = 3', 'W = HI', /declared parameter/],
    ['HI = W + 1', 'W = 3', /duplicate parameter/],
    ['logic clk', 'logic W', /collides/],
    ['W-1:0', 'W+65535:0', /0..65535/],
    ['W-1:0', 'W+' + '0+'.repeat(16) + '1:0', /too many terms/],
    ['tag <= en', 'tag <= data[HI+1]', /outside/],
    ['tag <= en', 'tag <= W', /unknown signal/],
    ["stage <= '1", "stage <= 'x", /token/],
    ['q <= en', 'q <= (W+1) & en', /unknown signal/],
  ])
    assert.throws(() => parse(source.replace(before, after)), re);
  for (const [parameters, re] of [
    [{ W: 0 }, /0..65535/],
    [{ W: 1.1 }, /0..65535/],
    [{ W: 3, HI: 3 }, /width/],
    [{ W: 257 }, /256/],
    [{ Missing: 4 }, /unknown parameter/],
    [[], /plain JSON|expected object/],
  ])
    assert.throws(() => parse(source, parameters), re);
  const options = Object.defineProperty({}, 'W', {
    enumerable: true,
    get() {
      throw Error('must not call getters');
    },
  });
  assert.throws(() => parse(source, options), /data properties/);
});

test('all 14 SN74HC74N pins, inverse outputs and the last spare channel have checked roles', () => {
  for (const W of [1, 3, 8]) {
    const { ir } = parse(source, { W });
    const bank = mapRegisters(ir);
    const trace = checkRegisters(ir, bank);
    assert.equal(bank.components.length, W + 1);
    assert.deepEqual(trace.unused, ['U' + (W + 1) + '.B']);
    assert.equal(trace.bits.length, 2 * W + 1);
    const drivers = new Map(ir.core.logic.ports.map((p) => [p.name, p.source]));
    const signalNames = [
      ...Array.from({ length: W }, (_, i) => 'q[' + (W - 1 - i) + ']'),
      'tag',
      ...Array.from({ length: W }, (_, i) => 'stage[' + (W + 3 - i) + ']'),
    ];
    for (const [i, r] of ir.core.registers.entries()) {
      const part = bank.components[Math.floor(i / 2)];
      const { terminals: p, id } = part;
      const [clr, d, clk, pre, q, qn] = i % 2 ? [13, 12, 11, 10, 9, 8] : [1, 2, 3, 4, 5, 6];
      assert.equal(p[7], 'GND');
      assert.equal(p[14], 'VCC');
      assert.equal(p[clr], r.reset ? 'VCC' : 'rst_n');
      assert.equal(p[pre], r.reset ? 'rst_n' : 'VCC');
      assert.equal(p[clk], 'clk');
      assert.equal(p[d], drivers.get(r.next));
      assert.equal(p[q], r.name);
      assert.equal(p[qn], '$nc_' + id + '_' + qn);
      assert.equal(trace.bits[i].signal, signalNames[i]);
    }
    for (const part of bank.components) {
      for (const pin of Object.keys(part.terminals)) {
        const saved = part.terminals[pin];
        part.terminals[pin] = 'BROKEN';
        assert.throws(
          () => checkRegisters(ir, bank),
          (e) => e.message.includes(part.id + '.' + pin + ':'),
        );
        part.terminals[pin] = saved;
      }
    }
    bank.components.at(-1).value = 'SN74HC00N';
    assert.throws(() => emitRegisterBank(ir, bank), /SN74HC74N/);
  }
});

test('only the explicit package request imposes the physical control restrictions', () => {
  const { ir } = parse(source);
  for (const [text, re] of [
    [source.replace('posedge clk', 'negedge clk'), /rising/],
    [source.replace(' or negedge rst_n', ''), /active-low/],
    [source.replace('negedge rst_n', 'posedge rst_n').replace('!rst_n', 'rst_n'), /active-low/],
  ]) {
    const other = parse(text).ir;
    assert.equal(compareSequentialVectors(other, parse(emitSequential(other)).ir).status, 'PASS');
    assert.equal(compareSequentialVectors(ir, other).reason, 'CONTROL_MISMATCH');
    assert.throws(() => mapRegisters(other), re);
    assert.throws(() => checkRegisters(other, mapRegisters(ir)), re);
  }
  const scalar = readSequential(
    readFileSync(file('docs/evidence/hdl/sequential/pipeline.sv'), 'utf8'),
  ).ir;
  const bank = mapRegisters(scalar);
  assert.equal(bank.components.length, 1);
  assert.deepEqual(checkRegisters(scalar, bank).unused, []);
  assert.match(emitRegisterBank(scalar, bank), /SN74HC74N U1/);
  const reserved = parse(source.replaceAll('clk', 'VCC')).ir;
  assert.throws(() => mapRegisters(reserved), /Reserved/);
});
test('CLI re-reads physical pin JSON, refuses stale or malformed mappings and never overwrites a directory', (t) => {
  const cwd = temp(t);
  const { json, out, read, result } = generate(cwd, 3);
  assert.deepEqual(result.roundTrip.status, 'PASS');
  assert.deepEqual(json('parameters'), { W: 3, HI: 4 });
  const ir = json('sequential'),
    bank = json('registers');
  assert.deepEqual(json('register-map'), checkRegisters(ir, bank));
  assert.equal(read('registers.sv'), emitRegisterBank(ir, bank));
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' });
  assert.equal(
    run('W3/sequential.json', 'read', '--vector', '--registers-from', 'W3/registers.json').status,
    0,
  );
  assert.equal(readFileSync(join(cwd, 'read/registers.sv'), 'utf8'), read('registers.sv'));
  assert.match(run(fixture, out, '--vector', '--registers').stderr, /EEXIST/);
  const bad = structuredClone(bank);
  bad.components[0].terminals[2] = 'en';
  writeFileSync(join(cwd, 'fault.json'), JSON.stringify(bad));
  for (const [args, re] of [
    [['--vector', '--registers-from', 'fault.json'], /U1\.2/],
    [['--vector', '--param', 'W=1', '--registers-from', 'W3/registers.json'], /package count/],
    [['--vector', '--param', 'W=1', '--param', 'W=2'], /repeated/],
    [['--vector', '--param', 'W=0'], /0..65535/],
    [['--param', 'W=1'], /requires/],
    [['--vector', '--registers', '--registers-from', 'fault.json'], /Choose/],
  ]) {
    const attempt = run(fixture, 'bad', ...args);
    assert.notEqual(attempt.status, 0);
    assert.match(attempt.stderr, re);
    assert.equal(existsSync(join(cwd, 'bad')), false);
  }
});
test(
  'Icarus checks the parameterized module, emitted output and actual pin instantiations against independent state values',
  { skip: process.env.SCHEMATIC_TEST_HDL !== '1' },
  (t) => {
    const cwd = temp(t);
    for (const W of [1, 3, 8]) {
      const { out } = generate(cwd, W);
      const lines = [
        'module tb;',
        'reg clk,rst_n,en; reg [2:' + (W + 1) + '] data;',
        'wire [' + (W - 1) + ':0] q; wire tag;',
        'capture OVERRIDE dut(clk,rst_n,en,data,q,tag);',
        'initial begin clk=0;',
      ];
      const expected = [];
      const mask = 2 ** W - 1;
      let q = 0,
        stage = mask,
        tag = 0;
      const observe = () => {
        lines.push('$display("%b",{q,tag});');
        expected.push(word(W, q) + tag);
      };
      function cycle(rst, en, d) {
        lines.push('rst_n=' + rst + '; en=' + en + '; data=' + d + '; #2;');
        if (!rst) {
          q = 0;
          stage = mask;
          tag = 0;
        }
        observe();
        lines.push('clk=1; #1;');
        if (rst) {
          if (en) [q, stage] = [stage, d];
          tag = en;
        }
        observe();
        lines.push('clk=0; #1;');
        observe();
      }
      cycle(0, 0, 0);
      for (let data = 0; data <= mask; data++) {
        cycle(1, 1, data);
        cycle(1, 0, mask - data);
      }
      cycle(1, 1, 0);
      cycle(0, 1, mask);
      lines.push('end endmodule');
      assert.equal(expected.length, 3 * (3 + 2 ** (W + 1)));
      function simulate(input) {
        writeFileSync(
          join(cwd, 'tb.sv'),
          lines.join('\n').replace('OVERRIDE', input === fixture ? '#(.W(' + W + '))' : ''),
        );
        const options = { cwd, encoding: 'utf8', timeout: 30000 };
        const base = process.env.IVERILOG_BASE;
        execFileSync(
          'iverilog',
          [
            ...(base ? ['-B', base] : []),
            '-g2012',
            '-s',
            'tb',
            '-o',
            'capture.vvp',
            input,
            model,
            'tb.sv',
          ],
          options,
        );
        return execFileSync('vvp', ['capture.vvp'], options).trim().split(/\r?\n/);
      }
      for (const input of [fixture, join(out, 'emitted.sv'), join(out, 'registers.sv')])
        assert.deepEqual(simulate(input), expected);
      const reversed = join(cwd, 'reversed.sv');
      writeFileSync(
        reversed,
        emitSequential(parse(source.replace('posedge clk', 'negedge clk'), { W }).ir),
      );
      const actual = simulate(reversed);
      assert.equal(actual.length, expected.length);
      assert.ok(actual.some((row, i) => i % 3 === 1 && row !== expected[i]));
    }
  },
);
