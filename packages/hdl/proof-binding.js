// Browser preflight reconstructs the same UTF-8 candidate and checks the
// requested declarations. Verifying the Lean modules still requires replay.
import { parseUniqueJson } from '../core/json-text.js';
import { topologicalNodes } from '../logic/index.js';
import { readScalarTokens, tokenizeVerilog } from './read-verilog.js';

export const modules = [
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
export const targets = [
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
export const physicalModules = ['Encoded', 'PinLogic', 'PinProof', 'PinAudit'];
export const pinGoals = [
  'exactText',
  'solutions',
  'physical',
  'json',
  'wiring',
  'bound',
  'binding',
].map((name) => 'Pins.' + name);

export const limit = 8 * 1024 * 1024;
const encoder = new TextEncoder();

export function usesCones(contract, logic) {
  return contract.inputs.length > 16 || logic.nodes.length >= 24;
}

export function validScalarAudit({ goals, hashes, physical }) {
  const wired = physical !== undefined;
  const names = wired ? [...modules, ...physicalModules] : modules;
  const expected = wired ? [...targets, ...pinGoals] : targets;
  if (!hashes || JSON.stringify(goals) !== JSON.stringify(expected)) return false;
  const values = names.map((name) => hashes[name + '.lean']);
  return (
    Object.keys(hashes).length === names.length + (wired ? 4 : 3) &&
    new Set(values).size === names.length &&
    values.every((v) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v))
  );
}

function parse(source) {
  if (
    typeof source !== 'string' ||
    !source.isWellFormed() ||
    encoder.encode(source).byteLength > 1024 * 1024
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
  if (encoder.encode(json).byteLength > limit) throw Error('Proof input exceeds 8 MiB');
  parseUniqueJson(json, 1_000_000);
  return { 'candidate.json': json, 'actual.v': source, 'reference.v': reference ?? '' };
}
