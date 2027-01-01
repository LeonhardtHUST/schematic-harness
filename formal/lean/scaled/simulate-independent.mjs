// Icarus runs only the repository fixtures and their known mutants.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { examples, idleFault, parityExamples, specimen, text } from './specimens.mjs';

const names = (label, n) => Array.from({ length: n }, (_, i) => label + i);
const bit = (i) => 1n << BigInt(i);
const decode = (row) => row.split(' ').map((s) => BigInt('0x' + s));

function edges(width) {
  const all = bit(width) - 1n;
  return {
    inputs: names('X', width),
    outputs: names('Y', width),
    vectors: [0n, all, ...Array.from({ length: width }, (_, i) => [bit(i), all ^ bit(i)]).flat()],
    expected: (x) => x ^ ((x >> 1n) | ((x & 1n) << BigInt(width - 1))),
    badSpec: bit(width - 1),
    badWire: 1n,
  };
}

function arbitration(width, banks) {
  const count = banks * width;
  const size = 2 ** width;
  const mask = bit(width) - 1n;
  const vectors = [bit(count + banks - 1) | bit(count - 1) | bit(count - width), bit(count) | 1n];
  if (width > 16) {
    // Exercise every pair of simultaneous requests, plus both extremes.
    assert.equal(banks, 1);
    for (const enable of [0n, bit(width)]) {
      vectors.push(enable, enable | mask);
      for (let i = 0; i < width; i++) {
        vectors.push(enable | bit(i));
        for (let j = 0; j < i; j++) vectors.push(enable | bit(i) | bit(j));
      }
    }
  } else {
    // Every bank sees all local combinations, with different phases.
    for (let row = 0; row < 2 * size; row++) {
      let x = 0n;
      for (let k = 0; k < banks; k++) {
        const lane = (row + 79 * k) % (2 * size);
        x |= (BigInt(lane) & mask) * bit(width * k);
        if (lane >= size) x |= bit(count + k);
      }
      vectors.push(x);
    }
  }
  function expected(input) {
    let result = 0n;
    for (let k = 0; k < banks; k++) {
      if (!(input & bit(count + k))) continue;
      const requests = input & (mask * bit(width * k));
      result |= requests ? requests & -requests : bit(count + k);
    }
    return result;
  }
  return {
    inputs: [...names('R', count), ...names('E', banks)],
    outputs: [...names('G', count), ...names('I', banks)],
    vectors,
    expected,
    badSpec: vectors[0],
    badWire: vectors[1],
  };
}

function simulate(inputs, outputs, vectors, modules) {
  // These circuits have no state. Keep each vvp run within its own time and output limits.
  const batch = 32768;
  const rows = [];
  for (let start = 0; start < vectors.length; start += batch) {
    rows.push(...simulateBatch(inputs, outputs, vectors.slice(start, start + batch), modules));
  }
  assert.equal(rows.length, vectors.length);
  return rows;
}

function simulateBatch(inputs, outputs, vectors, modules) {
  const pins = (labels, bus) => labels.map((id, i) => '.' + id + '(' + bus + '[' + i + '])');
  const instance = (mod, wire) =>
    mod + ' u' + wire + '(' + [...pins(inputs, 'x'), ...pins(outputs, wire)].join(',') + ');';
  const wires = modules.map((_, i) => 'w' + i);
  const bench = [
    'module tb;',
    `reg [${inputs.length - 1}:0] x, rows [0:${vectors.length - 1}];`,
    'integer i;',
    'wire [' + (outputs.length - 1) + ':0] ' + wires.join(',') + ';',
    ...modules.map(([mod], i) => instance(mod, wires[i])),
    'initial begin',
    '$readmemh("inputs.txt", rows);',
    `for (i = 0; i < ${vectors.length}; i = i + 1) begin`,
    'x = rows[i]; #1; $display("' + wires.map(() => '%h').join(' ') + '",' + wires.join(',') + ');',
    'end',
    'end',
    'endmodule',
  ].join('\n');
  const cwd = mkdtempSync(join(tmpdir(), 'hdl-compare-'));
  try {
    writeFileSync(join(cwd, 'inputs.txt'), vectors.map((v) => v.toString(16)).join('\n') + '\n');
    writeFileSync(
      join(cwd, 'cases.v'),
      modules.map(([, source]) => source).join('\n') + '\n' + bench + '\n',
    );
    const base = process.env.IVERILOG_BASE;
    const args = base ? ['-B', base] : [];
    const options = { cwd, timeout: 30000, encoding: 'utf8', windowsHide: true };
    execFileSync(
      'iverilog',
      [...args, '-g2005', '-Wall', '-s', 'tb', '-o', 'out.vvp', 'cases.v'],
      options,
    );
    const lines = execFileSync('vvp', ['out.vvp'], { ...options, maxBuffer: 8 * 1024 * 1024 })
      .trim()
      .split(/\r?\n/);
    assert.equal(lines.length, vectors.length);
    return lines;
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

for (const name of examples) {
  const { files, wrongSpec, rewired, wrongOutput, width, banks } = await specimen(name);
  const busy = name === 'busy96';
  const parity = parityExamples.includes(name);
  const gated = name === 'enable96';
  const { inputs, outputs, vectors, expected, badSpec, badWire } = banks
    ? arbitration(width, banks)
    : gated
      ? {
          ...edges(width),
          outputs: ['odd', 'enabled'],
          vectors: edges(width - 1).vectors.flatMap((x) => [x, x | bit(width - 1)]),
          expected: (x) => {
            const data = x & (bit(width - 1) - 1n);
            return data.toString(2).replaceAll('0', '').length % 2
              ? 1n
              : x & bit(width - 1)
                ? 2n
                : 0n;
          },
          badSpec: bit(width - 2),
          badWire: bit(width - 1),
        }
      : parity
        ? {
            ...edges(width),
            outputs: ['odd', 'even'],
            // Count set bits independently of either XOR tree.
            expected: (x) => (x.toString(2).replaceAll('0', '').length % 2 ? 1n : 2n),
            badWire: bit(width - 1),
          }
        : busy
          ? {
              ...edges(width),
              outputs: ['busy', 'idle'],
              expected: (x) => (x ? 1n : 2n),
              badWire: bit(width - 1),
            }
          : edges(width);
  const circ = banks ? 'arbiter' : busy ? 'activity' : parity ? 'parity' : 'pinch';
  const model = banks ? 'lowest' : busy ? 'clear' : parity ? 'parity_ref' : 'detect';
  const branches = name === 'arbiter16' ? [false, true] : [];
  const lines = simulate(inputs, outputs, vectors, [
    [circ, files['actual.v']],
    [model, files['reference.v']],
    ['faulty', wrongSpec['reference.v'].replace('module ' + model, 'module faulty')],
    ['changed', rewired.source.replace('module ' + circ, 'module changed')],
    ...branches.map((enabled, i) => [
      'branch' + i,
      idleFault(files, enabled)['reference.v'].replace('module ' + model, 'module branch' + i),
    ]),
  ]);
  const wrongBit = bit(outputs.indexOf(wrongOutput));
  const rewiredBit = busy || parity ? 2n : 1n;
  const failures = [0, 0];
  const idle = branches.map(() => 0);
  for (const [row, line] of lines.entries()) {
    const [actual, reference, bad, wire, ...faults] = decode(line);
    const x = vectors[row];
    assert.equal(actual, expected(x));
    assert.equal(reference, actual);
    if (bad !== actual) {
      assert.equal(bad ^ actual, wrongBit);
      failures[0]++;
    }
    if (wire !== actual) {
      assert.equal(wire ^ actual, rewiredBit);
      failures[1]++;
    }
    if (x === badSpec) assert.equal(bad ^ actual, wrongBit);
    if (x === badWire) assert.equal(wire ^ actual, rewiredBit);
    for (const [i, enabled] of branches.entries()) {
      const bank = (x >> 16n) & 0xffffn;
      const difference = Boolean(x & bit(33)) === enabled && bank === (enabled ? bit(15) : 0n);
      assert.equal(faults[i] ^ actual, difference ? bit(33) : 0n);
      if (difference) idle[i]++;
    }
  }
  assert.ok(failures.every((n) => n > 0));
  assert.ok(idle.every((n) => n > 0));
  console.log(
    JSON.stringify({
      name,
      vectors: lines.length,
      wrongSpec: failures[0],
      wrongWire: failures[1],
      ...(branches.length && { disabled: idle[0], enabled: idle[1] }),
    }),
  );
}

// Separate scalar stress case. D0 is the low bit of the first byte.
const inputs = names('D', 256);
const active = BigInt('0x' + 'fe'.repeat(32));
const flipped = active ^ bit(248);
const vectors = [0n, bit(256) - 1n, active, ...inputs.map((_, i) => active ^ bit(i))];
const bytecheck = text('fanin256.bytecheck.v');
const lines = simulate(inputs, ['Y'], vectors, [
  ['require_all', text('fanin256.v')],
  ['checks', text('fanin256.spec.v')],
  ['bytecheck', bytecheck],
  ['faulty', bytecheck.replace('module bytecheck', 'module faulty').replace('D248 |', '~D248 |')],
]);
let wrongSpec = 0;
for (const [i, line] of lines.entries()) {
  const [actual, reversed, bytes, bad] = decode(line);
  assert.equal(actual, BigInt(vectors[i] === active));
  assert.equal(reversed, actual);
  assert.equal(bytes, actual);
  assert.equal(bad, BigInt(vectors[i] === flipped));
  if (bad !== actual) wrongSpec++;
}
assert.equal(wrongSpec, 2);
console.log(JSON.stringify({ name: 'fanin256', vectors: lines.length, wrongSpec }));

// Drop one redundant occurrence of D127 without changing the interface.
const parity = text('parity256.spec.v');
const altered = parity
  .replace('module columns', 'module broken')
  .replace(' ^ D127 ^ D127;', ' ^ D127;');
const rows = edges(256).vectors;
const results = simulate(inputs, ['Y'], rows, [
  ['odd', text('parity256.v')],
  ['columns', parity],
  ['broken', altered],
]);
let differences = 0;
for (const [i, line] of results.entries()) {
  const [actual, reference, bad] = decode(line);
  const ones = rows[i].toString(2).replaceAll('0', '').length;
  assert.equal(actual, BigInt(ones % 2));
  assert.equal(reference, actual);
  assert.equal(bad, actual ^ ((rows[i] >> 127n) & 1n));
  if (bad !== actual) differences++;
}
assert.equal(differences, 257);
console.log(JSON.stringify({ name: 'parity256', vectors: results.length, wrongSpec: differences }));
