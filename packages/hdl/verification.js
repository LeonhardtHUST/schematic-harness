import { atInterface } from './interface.js';
import { createHash } from 'node:crypto';
import { compareLogic } from '../equivalence/index.js';
import { reproduces, traceDifference } from './differences.js';
import { readVerilog, VerilogError } from './read-verilog.js';

// Reviewed export bytes only. The archive index is checked against the files,
// theorem names and receipts in tests/hdl/verification.test.js and replayed in CI.
// Never use a receipt from a project, reference file, or client as authority.
const archive = [
  [
    'dsh/',
    'half',
    '556b4e6918506488c963f124e81b674623faeb9103f52b5c268cf407f9b69418',
    '6c1a1c5c8e9733090eb92525808e9f9871bfc2b6dd83da8a5e73313a48a91458',
  ],
  [
    'dsh/nand/',
    'nand',
    'edbec4f754ebcb2e4d6486c428078075832a6f5b8b6665d9067e15bf89bb2879',
    '7b782e2f9d0b058f30cad472cd8626e0cae0c4b5ef70989c1ef5c783128ee9fa',
  ],
  [
    'siyuan/after-',
    'mixed',
    'fbdf0f73044a880172badef0dbfa0a4a3c6ae6717a8658fc9e65f4c212ed5307',
    '0634caee243e26622d446e525dea8ed508845c9b909fb11e9a506fd9e202b10f',
  ],
  [
    'adder/',
    'adder',
    '64cb6d655c6ab08f2dfbf3dc8cfebac8c46c2cb65ed50f1a22aeffb70d5dbab1',
    '95e07027b5c03eb58c8942c9d13231c50234b0752c1369ee9403d3c1f2f4bd1b',
  ],
];
const sha = (text) => createHash('sha256').update(text).digest('hex');
function proof(style, digest) {
  const assign = style === 'assign';
  const match = archive.find((row) => row[assign ? 2 : 3] === digest);
  if (!match) return { status: 'UNMATCHED' };
  const [prefix, name] = match;
  return {
    status: 'MATCHED',
    scope: 'export',
    lean: '4.8.0',
    artifact: prefix + style + '.v',
    theorem:
      name === 'adder'
        ? 'readbackSpec'
        : 'Hosts.' + name + (assign ? 'Assign' : 'Structural') + 'Correct',
  };
}

function compare(left, right) {
  const result = compareLogic(left, right);
  if (result.status !== 'FAIL') return result;
  if (!reproduces(left, right, result.counterexample))
    return { status: 'UNKNOWN', reason: 'COUNTEREXAMPLE_MISMATCH', checked: 0 };
  return result;
}

const unsupported = (error) => {
  if (!(error instanceof VerilogError)) throw error;
  return {
    status: 'UNSUPPORTED',
    checked: 0,
    reason: error.code,
    line: error.line,
    column: error.column,
  };
};

// The readback, optional reference, and Lean catalog answer different questions.
// Use the real emitted text for both comparisons, including its exact port names.
export function verifyExport(exported, ir, contract, style, reference) {
  const binding = {
    irSha256: sha(JSON.stringify(ir)),
    contractSha256: sha(JSON.stringify(contract)),
    style,
    sourceSha256: sha(exported.source),
    ...(reference !== undefined && { referenceSha256: sha(reference) }),
  };
  const result = {
    format: 'hdl-verification/1',
    binding,
    proof: proof(style, binding.sourceSha256),
  };
  let actual;
  try {
    actual = readVerilog(exported.source).logic;
    result.readback = compare(atInterface(exported), actual);
  } catch (error) {
    result.readback = unsupported(error);
  }
  if (reference === undefined) return result;
  if (result.readback.status !== 'PASS') {
    result.comparison = { status: 'UNKNOWN', checked: 0, reason: 'READBACK_NOT_VERIFIED' };
    return result;
  }
  try {
    const parsed = readVerilog(reference.replace(/^\uFEFF/, ''));
    result.comparison = compare(parsed.logic, actual);
    if (result.comparison.status === 'FAIL') {
      Object.assign(
        result,
        traceDifference(exported, parsed, actual, result.comparison.counterexample),
      );
    }
  } catch (error) {
    result.comparison = unsupported(error);
  }
  return result;
}
