import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const vectors = Array.from({ length: 8 }, (_, n) => [n >> 2, (n >> 1) & 1, n & 1]);
const probes = vectors.map(
  ([a, b, c]) => `eval -set A ${a} -set B ${b} -set CIN ${c} -show SUM -show COUT`,
);
const digest = (s) => createHash('sha256').update(s).digest('hex');

export function readEvaluations(log) {
  // Count every observation, including malformed or unknown outputs that the
  // two-state parser would otherwise skip.
  assert.equal((log.match(/Eval result:/g) ?? []).length, vectors.length * 2);
  const results = [
    ...log.matchAll(
      /^[ \t]*Eval result: \\SUM = 1'([01])\.\s+Eval result: \\COUT = 1'([01])\.[ \t]*\r?$/gm,
    ),
  ];
  assert.equal(results.length, vectors.length);
  const failures = vectors.filter(([a, b, c], i) => {
    const [, sum, carry] = results[i];
    return Number(sum) !== (a + b + c) % 2 || Number(carry) !== Math.floor((a + b + c) / 2);
  });
  return failures.map((v) => v.join(''));
}

export function probe(cwd, expected) {
  const verilog = readFileSync(join(cwd, 'adder.v'));
  const run = (script) =>
    execFileSync(process.env.YOSYS || 'yowasp-yosys', ['-p', script], {
      cwd,
      encoding: 'utf8',
      timeout: 240_000,
    });
  run(
    'read_verilog -noautowire adder.v; hierarchy -check -top adder; check -assert; write_json adder.json',
  );
  const json = readFileSync(join(cwd, 'adder.json'), 'utf8');
  const { creator, modules } = JSON.parse(json);
  assert.deepEqual(Object.keys(modules), ['adder']);
  const { ports, cells } = modules.adder;
  const names = ['A', 'B', 'CIN', 'SUM', 'COUT'];
  assert.deepEqual(Object.keys(ports).sort(), [...names].sort());
  for (const [i, name] of names.entries()) {
    assert.equal(ports[name].direction, i < 3 ? 'input' : 'output');
    assert.equal(ports[name].bits.length, 1);
  }
  assert.deepEqual(
    Object.values(cells)
      .map((c) => c.type)
      .sort(),
    [...Array(9).fill('$and'), ...Array(9).fill('$not')],
  );
  const log = run(['read_json adder.json', ...probes].join('; '));
  const failures = readEvaluations(log);
  assert.deepEqual(failures, expected);
  return { creator, source: digest(verilog), netlist: digest(json), failures };
}

// M0 hand-written control. Production probes use the actual exported bytes.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const source = readFileSync(new URL('adder.v', import.meta.url), 'utf8');
  for (const [label, verilog, expected] of [
    ['reference', source, []],
    ['mutant', source.replace('NAB & NXC', 'NAB & NAB'), ['011', '101']],
  ]) {
    const cwd = mkdtempSync(join(tmpdir(), 'adder-'));
    writeFileSync(join(cwd, 'adder.v'), verilog);
    console.log({ label, cwd, ...probe(cwd, expected) });
    if (process.argv[2]) {
      writeFileSync(join(process.argv[2], label + '.json'), readFileSync(join(cwd, 'adder.json')), {
        flag: 'wx',
      });
    }
  }
}
