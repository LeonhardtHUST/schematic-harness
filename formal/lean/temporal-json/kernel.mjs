import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { auditLimits } from '../audit-limits.mjs';
import { createHash } from 'node:crypto';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const run = promisify(execFile);
const flags = ['-j', '1', '-s', '65536', '-M', '1536'];

export const temporalModules = [
  '../Lowering',
  '../sequential/Sequential',
  ...['Lexer', 'Grammar', 'Scalar', 'Equations', 'Equivalence', 'Validation', 'ReadArtifact'].map(
    (n) => '../frontend/' + n,
  ),
  ...['SVBits', 'SVGrammar', 'SVTrace', 'ReadSV'].map((n) => '../sv-frontend/' + n),
  '../temporal-json/Temporal',
  '../temporal-json/ReadTemporal',
];

export const expected = (names) =>
  names.map((name) => "'" + name + "' does not depend on any axioms").join('\n');

export function kernel(dir) {
  const path = (name) => join(dir, name);
  const write = (name, data) => writeFileSync(path(name), data);
  const sha = (name) =>
    createHash('sha256')
      .update(readFileSync(path(name)))
      .digest('hex');
  const binary = process.env.SCHEMATIC_LEAN || 'lean';
  const options = () => ({
    cwd: dir,
    ...auditLimits(),
    encoding: 'utf8',
    maxBuffer: 256 * 1024,
    env: { ...process.env, LEAN_PATH: dir },
  });
  const output = ({ stdout, stderr }) => (stdout + stderr).replaceAll('\r\n', '\n').trim();

  function lean(argv, status = 0) {
    const result = spawnSync(binary, [...flags, ...argv], options());
    if (result.error) throw result.error;
    const text = output(result);
    if (result.signal)
      throw Error('Lean terminated by ' + result.signal + ': ' + text.slice(-1500));
    assert.equal(result.status, status, text.slice(0, 1500));
    return text;
  }

  const args = (name) => ['-o', name + '.olean', name + '.lean'];
  function checked(name, out) {
    assert.equal(
      out,
      name === 'Lowering'
        ? expected(['Lowering.fourNand', 'Lowering.expandCorrect', 'Lowering.lowerCorrect'])
        : '',
    );
  }
  function compile(name) {
    checked(name, lean(args(name)));
  }

  // Files in each list are ordered by import. Do not start a dependent
  // module after a failure or remove the directory under a running sibling.
  async function pair(left, right) {
    let failed;
    async function chain(names) {
      for (const name of names) {
        if (failed) return;
        try {
          const result = await run(binary, [...flags, ...args(name)], options());
          checked(name, output(result));
        } catch (error) {
          failed ??= error.killed ? Error('Audit deadline exceeded') : error;
          return;
        }
      }
    }
    await Promise.all([chain(left), chain(right)]);
    if (failed) throw failed;
  }

  // A specialized proof must keep its original Lean import name. Hash the
  // actual bytes written to that path under the repository template name.
  function stage(url, inputs, targets, templates = {}) {
    const hashes = {};
    for (const file of ['../lean-toolchain', ...[...inputs, ...targets].map((m) => m + '.lean')]) {
      const name = basename(file);
      const source = templates[name] ?? file;
      copyFileSync(new URL(source, url), path(name));
      hashes[basename(source)] = sha(name);
    }
    const version = lean(['--version']);
    assert.match(version, /^Lean \(version 4\.8\.0,/);
    return { version, hashes };
  }
  function build(url, inputs, targets, templates) {
    const report = stage(url, inputs, targets, templates);
    for (const module of inputs) compile(basename(module));
    return report;
  }
  return { path, write, sha, lean, compile, pair, stage, build };
}
