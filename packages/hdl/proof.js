// Compile only repository-owned Lean files. A candidate is UTF-8 data in
// fixed filenames. A client cannot select an executable, a command or a path.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual, promisify } from 'node:util';
import { parseUniqueJson } from '../core/json-text.js';
import { topologicalNodes } from '../logic/index.js';
import { readScalarTokens, tokenizeVerilog } from './read-verilog.js';
import { atInterface } from './interface.js';
import { pinTable } from './pin-table.js';

const run = promisify(execFile);
const modules = [
  'Lexer',
  'Grammar',
  'Scalar',
  'Equations',
  'Equivalence',
  'Validation',
  'ReadArtifact',
  'Prove',
  'Audit',
];
const targets = [
  'HDL.accepted',
  'HDL.complete',
  'HDL.unique',
  'HDL.recognizes',
  'HDL.deterministic',
  'HDL.parseScalar',
  'HDL.total',
  'HDL.uniqueOutputs',
  'HDL.buildEq',
  'HDL.sameCorrect',
  'HDL.validateTokens',
  'HDL.validate',
  'HDL.verified',
  'UserCircuit.evidence',
  'UserCircuit.correct',
  'FrontendAudit.binding',
];
const physicalModules = ['Encoded', 'PinLogic', 'PinProof', 'PinAudit'];
const pinGoals = ['exactText', 'solutions', 'physical', 'json', 'wiring', 'bound', 'binding'].map(
  (name) => 'Pins.' + name,
);
const expected = (names) =>
  names.map((name) => "'" + name + "' does not depend on any axioms").join('\n');
const sha = (value) => createHash('sha256').update(value).digest('hex');
const limit = 8 * 1024 * 1024;

function parse(source) {
  if (
    typeof source !== 'string' ||
    !source.isWellFormed() ||
    Buffer.byteLength(source) > 1024 * 1024
  )
    throw Error('Expected UTF-8 Verilog up to 1 MiB');
  const tokens = tokenizeVerilog(source.replace(/^\uFEFF/, ''));
  if (tokens.some((t) => t.text.length > 256)) throw Error('Proof token exceeds 256 characters');
  return { tokens: tokens.slice(0, -1).map((t) => t.text), logic: readScalarTokens(tokens).logic };
}

export function candidate(source, diagram, reference) {
  const actual = parse(source);
  if (diagram === undefined) diagram = actual.logic;
  topologicalNodes(diagram);
  const input = { diagram, actual, reference: reference === undefined ? null : parse(reference) };
  const json = JSON.stringify(input);
  if (Buffer.byteLength(json) > limit) throw Error('Proof input exceeds 8 MiB');
  parseUniqueJson(json, 1_000_000);
  return { 'candidate.json': json, 'actual.v': source, 'reference.v': reference ?? '' };
}

async function sources(list) {
  const files = {};
  for (const name of list) {
    const file = name + '.lean';
    const folder = physicalModules.includes(name) ? 'physical' : 'frontend';
    files[file] = await readFile(
      new URL('../../formal/lean/' + folder + '/' + file, import.meta.url),
      'utf8',
    );
  }
  return files;
}

export async function compileProof(files, { lean = 'lean', signal, physical } = {}, afterAudit) {
  const input = parseUniqueJson(files['candidate.json'], 1_000_000);
  if ((input.reference === null) !== (files['reference.v'] === ''))
    throw Error('Proof reference binding mismatch');
  const dir = await mkdtemp(join(tmpdir(), 'hdl-proof-'));
  try {
    const list = physical === undefined ? modules : [...modules, ...physicalModules];
    const inputs = { ...files, ...(await sources(list)) };
    if (physical !== undefined) {
      inputs['physical.json'] = JSON.stringify(physical);
      if (!Array.isArray(physical) || Buffer.byteLength(inputs['physical.json']) > limit)
        throw Error('Invalid electrical table');
    }
    const hashes = {};
    for (const name of [
      'candidate.json',
      'actual.v',
      'reference.v',
      ...(physical === undefined ? [] : ['physical.json']),
      ...list.map((m) => m + '.lean'),
    ]) {
      hashes[name] = sha(inputs[name]);
      await writeFile(join(dir, name), inputs[name], { flag: 'wx' });
    }
    const env = { LEAN_PATH: dir };
    for (const key of [
      'PATH',
      'SystemRoot',
      'WINDIR',
      'TEMP',
      'TMP',
      'HOME',
      'USERPROFILE',
      'ELAN_HOME',
    ])
      if (process.env[key]) env[key] = process.env[key];
    const exec = async (args) => {
      const { stdout, stderr } = await run(lean, args, {
        cwd: dir,
        env,
        windowsHide: true,
        signal,
        timeout: 120000,
        killSignal: 'SIGKILL',
        maxBuffer: 256 * 1024,
      });
      return (stdout + stderr).replaceAll('\r\n', '\n').trim();
    };
    const version = await exec(['--version']);
    if (!version.startsWith('Lean (version 4.8.0,')) throw Error('Lean 4.8.0 required');
    for (const name of list) {
      const audit = name === 'Audit' ? targets : name === 'PinAudit' ? pinGoals : null;
      const log = await exec([
        '-s',
        '65536',
        '-j',
        '1',
        '-M',
        '1536',
        ...(audit ? [] : ['-o', name + '.olean']),
        name + '.lean',
      ]);
      if (log !== (audit ? expected(audit) : '')) throw Error('Unexpected Lean output in ' + name);
    }
    if (afterAudit) await afterAudit(dir, exec);
    return {
      format: 'hdl-proof/1',
      lean: '4.8.0',
      goals: physical === undefined ? targets : [...targets, ...pinGoals],
      ...(physical === undefined ? {} : { physical }),
      axioms: [],
      hashes,
      candidate: input,
      source: files['actual.v'],
      reference: files['reference.v'] || null,
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// Rebuild the JS graphs and all kernel proofs. The record contains no code
// to run. A matching digest alone is insufficient for acceptance.
export async function replayProof(proof, options) {
  if (proof?.format === 'hdl-cones/1') {
    const { replayCones } = await import('./proof-cones.js');
    const result = await replayCones(proof, options);
    if (result.status !== 'PROVED')
      throw Error('Use hdl-prove-cones.mjs to replay individual outputs');
    return result.certificate;
  }
  if (proof?.format !== 'hdl-proof/1') throw Error('Expected hdl-proof/1');
  const data = candidate(proof.source, proof.candidate?.diagram, proof.reference ?? undefined);
  if (
    !isDeepStrictEqual(JSON.parse(data['candidate.json']), proof.candidate) ||
    Object.entries(data).some(([file, value]) => proof.hashes?.[file] !== sha(value))
  )
    throw Error('Proof input or binding changed');
  const fresh = await compileProof(data, { ...options, physical: proof.physical });
  if (!isDeepStrictEqual(fresh, proof)) throw Error('Proof record differs from replay');
  return fresh;
}

// Limit concurrent kernel invocations across local, embedded and paired
// sessions. A cancelled preview releases its slot after the child exits.
let active = 0;
export async function withProofSlot(lean, signal, action) {
  if (!lean) return { status: 'UNAVAILABLE' };
  if (active >= 2) return { status: 'UNKNOWN', reason: 'BUSY' };
  active++;
  try {
    return await action();
  } catch (error) {
    return error.code === 'ENOENT'
      ? { status: 'UNAVAILABLE' }
      : {
          status: 'UNKNOWN',
          reason: signal?.aborted
            ? 'CANCELLED'
            : error.killed ||
                error.timedOut ||
                /excessive memory|maximum heartbeats|deep recursion/i.test(
                  String(error.stdout) + error.stderr,
                )
              ? 'LIMIT'
              : 'CHECK_FAILED',
        };
  } finally {
    active--;
  }
}

export async function proveExport(exported, reference, lean, signal, ir, contract) {
  return withProofSlot(lean, signal, async () => {
    const { comparison, readback } = exported.verification;
    if (readback.status === 'FAIL' || readback.status === 'UNSUPPORTED')
      return { status: 'UNKNOWN', reason: 'READBACK_REJECTED' };
    const include =
      reference !== undefined && !['FAIL', 'UNSUPPORTED'].includes(comparison?.status);
    const files = candidate(
      exported.source,
      atInterface(exported),
      include ? reference : undefined,
    );
    const scope = include ? 'diagram-export-reference' : 'diagram-export';
    const physical = pinTable(ir, contract, exported.ports);
    if (contract.inputs.length > 16 || exported.logic.nodes.length >= 24) {
      const { proveCones } = await import('./proof-cones.js');
      return { scope, ...(await proveCones(files, { lean, signal, physical })) };
    }
    const certificate = await compileProof(files, { lean, signal, physical });
    return { status: 'PROVED', scope, certificate };
  });
}
