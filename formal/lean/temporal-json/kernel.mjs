import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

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
  function lean(argv, status = 0) {
    const cancelled = process.env.SCHEMATIC_AUDIT_CANCEL;
    if (cancelled && existsSync(cancelled)) throw Error('Audit cancelled');
    const result = spawnSync(
      process.env.SCHEMATIC_LEAN || 'lean',
      ['-j', '1', '-s', '65536', '-M', '1536', ...argv],
      {
        cwd: dir,
        timeout: 180000,
        killSignal: 'SIGKILL',
        encoding: 'utf8',
        maxBuffer: 256 * 1024,
        env: { ...process.env, LEAN_PATH: dir },
      },
    );
    if (result.error) throw result.error;
    const text = (result.stdout + result.stderr).replaceAll('\r\n', '\n').trim();
    assert.equal(result.status, status, text.slice(0, 1500));
    return text;
  }

  function compile(name) {
    const out = lean(['-o', name + '.olean', name + '.lean']);
    assert.equal(
      out,
      name === 'Lowering'
        ? expected(['Lowering.fourNand', 'Lowering.expandCorrect', 'Lowering.lowerCorrect'])
        : '',
    );
  }
  function build(url, inputs, targets) {
    const hashes = {};
    for (const file of ['../lean-toolchain', ...[...inputs, ...targets].map((m) => m + '.lean')]) {
      const name = basename(file);
      copyFileSync(new URL(file, url), path(name));
      hashes[name] = sha(name);
    }
    const version = lean(['--version']);
    assert.match(version, /^Lean \(version 4\.8\.0,/);
    for (const module of inputs) compile(basename(module));
    return { version, hashes };
  }
  return { path, write, sha, lean, compile, build };
}
