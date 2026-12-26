import { createHash } from 'node:crypto';
import { compareLogic } from '../equivalence/index.js';
import { evaluateLogic } from '../logic/index.js';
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
  const { inputs, differentOutputs, left: expected, right: observed } = result.counterexample;
  const a = evaluateLogic(left, inputs);
  const b = evaluateLogic(right, inputs);
  // Independently replay the entire assignment before reporting a difference.
  if (
    !differentOutputs.length ||
    Object.keys(a).some(
      (k) =>
        a[k] !== expected[k] ||
        b[k] !== observed[k] ||
        (a[k] !== b[k]) !== differentOutputs.includes(k),
    )
  )
    return { status: 'UNKNOWN', reason: 'COUNTEREXAMPLE_MISMATCH', checked: 0 };
  return result;
}

// Schematic net names need not be Verilog identifiers. Compare the *port*
// names in the emitted namespace, reserving a separate namespace for gates
// (including omitted gates) so a renamed input cannot shadow a node.
function atInterface({ logic, ports }) {
  const ref = (id) => (Object.hasOwn(ports, id) ? ports[id].name : '@' + id);
  return {
    ...logic,
    ports: logic.ports.map((p) => ({
      ...p,
      name: ref(p.name),
      ...(p.direction === 'output' && { source: ref(p.source) }),
    })),
    nodes: logic.nodes.map((n) => ({ ...n, id: ref(n.id), args: n.args.map(ref) })),
  };
}

function locations(exported, reference, names) {
  const drivers = new Map(
    exported.logic.ports
      .filter((p) => p.direction === 'output')
      .map((p) => [exported.ports[p.name].name, p]),
  );
  return names.map((output) => {
    const { name, source: driver } = drivers.get(output);
    return {
      output,
      driver,
      outputLine: exported.ports[name].driverLine,
      driverLine: exported.nodes[driver].line,
      ...exported.origins[driver],
      reference: reference.origins[output].assignment,
    };
  });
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

// Restrict input-pin attribution to one changed operand in otherwise identical
// named gate graphs. A different decomposition only supports output tracing.
function changedPin(exported, left, right, inputs) {
  if (left.nodes.length !== right.nodes.length) return;
  const ports = new Map(left.ports.map((p) => [p.name, p.source]));
  if (right.ports.some((p) => ports.get(p.name) !== p.source)) return;
  const expected = new Map(left.nodes.map((n) => [n.id, n]));
  let diff;
  for (const gate of right.nodes) {
    const before = expected.get(gate.id);
    if (before?.op !== gate.op) return;
    for (const [index, source] of gate.args.entries()) {
      if (source === before.args[index]) continue;
      if (diff) return;
      diff = { name: gate.id, index, source, reference: before.args[index] };
    }
  }
  if (!diff) return;
  const entry = Object.entries(exported.nodes).find(([, node]) => node.name === diff.name);
  if (!entry) return;
  const [id, node] = entry;
  const origin = exported.origins[id];
  const pin = origin.pins?.[diff.index ? 'B' : 'A'];
  if (!pin || node.args[diff.index] !== diff.source) return;
  // Observe the two input wires in the same row without creating a new port
  // name or changing the logic. The source of an output is not a gate input.
  const probe = (logic, source) => {
    const port = logic.ports.find((p) => p.direction === 'output');
    const ports = logic.ports.map((p) => (p === port ? { ...p, source } : p));
    return evaluateLogic({ ...logic, ports }, inputs)[port.name];
  };
  const before = probe(left, diff.reference);
  const after = probe(right, diff.source);
  if (before === after) return;
  return {
    component: origin.component,
    pin,
    driver: id,
    driverLine: node.line,
    net: origin.inputNets[diff.index],
    expected: { signal: diff.reference, value: before },
    observed: { signal: diff.source, value: after },
  };
}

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
      result.locations = locations(
        exported,
        parsed,
        result.comparison.counterexample.differentOutputs,
      );
      const pin = changedPin(
        exported,
        parsed.logic,
        actual,
        result.comparison.counterexample.inputs,
      );
      if (pin) result.changedInput = pin;
    }
  } catch (error) {
    result.comparison = unsupported(error);
  }
  return result;
}
