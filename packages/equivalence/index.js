import { LogicIRError, topologicalNodes } from '../logic/index.js';

const MAX_INPUTS = 16;
const MAX_ENTRIES = 50_000;
const MAX_BITS = 32 * 1024 * 1024;

function prepare(ir) {
  const nodes = topologicalNodes(ir);
  const inputs = ir.ports
    .filter((p) => p.direction === 'input')
    .map((p) => p.name)
    .sort();
  const outputs = new Map(
    ir.ports.filter((p) => p.direction === 'output').map((p) => [p.name, p.source]),
  );
  return { nodes, inputs, outputs };
}

// Bit i represents row i of a truth table. Each input alternates runs of zeros
// and ones, with the last input changing on every row. Keep NOT within the mask.
function inputColumns(names, rows) {
  return new Map(
    names.map((name, i) => {
      const run = rows >> (i + 1);
      const pattern = '1'.repeat(run) + '0'.repeat(run);
      return [name, BigInt('0b' + pattern.repeat(rows / pattern.length))];
    }),
  );
}

function gate(op, a, b, mask) {
  switch (op) {
    case 'zero':
      return 0n;
    case 'one':
      return mask;
    case 'not':
      return mask ^ a;
    case 'and':
      return a & b;
    case 'nand':
      return mask ^ (a & b);
    case 'or':
      return a | b;
    case 'nor':
      return mask ^ (a | b);
    case 'xor':
      return a ^ b;
    default:
      throw new LogicIRError('UNSUPPORTED_OP', 'op', 'unsupported comparison operation');
  }
}

function simulate(graph, inputs, mask) {
  const values = new Map(inputs);
  for (const {
    id,
    op,
    args: [a, b],
  } of graph.nodes)
    values.set(id, gate(op, values.get(a), values.get(b), mask));
  return new Map([...graph.outputs].map(([name, source]) => [name, values.get(source)]));
}

function atRow(columns, bit) {
  return Object.fromEntries([...columns].map(([name, column]) => [name, column & bit ? 1 : 0]));
}

function compare(left, right) {
  const outputs = [...left.outputs.keys()].sort();
  const names = left.inputs;
  if (
    names.length !== right.inputs.length ||
    names.some((n, i) => n !== right.inputs[i]) ||
    outputs.length !== right.outputs.size ||
    outputs.some((n) => !right.outputs.has(n))
  ) {
    return {
      status: 'UNSUPPORTED',
      checked: 0,
      reason: 'INTERFACE_MISMATCH',
      left: { inputs: names, outputs },
      right: { inputs: right.inputs, outputs: [...right.outputs.keys()].sort() },
    };
  }
  const rows = 2 ** names.length;
  const bits = rows * (names.length + outputs.length * 2 + left.nodes.length + right.nodes.length);
  if (names.length > MAX_INPUTS || bits > MAX_BITS)
    return { status: 'UNKNOWN', checked: 0, reason: 'BUDGET_EXCEEDED' };

  const inputs = inputColumns(names, rows);
  const mask = (1n << BigInt(rows)) - 1n;
  const a = simulate(left, inputs, mask);
  const b = simulate(right, inputs, mask);
  let differences = 0n;
  for (const name of outputs) differences |= a.get(name) ^ b.get(name);
  if (!differences) return { status: 'PASS', checked: rows };

  const first = differences & -differences;
  const counterexample = {
    inputs: atRow(inputs, first),
    left: atRow(a, first),
    right: atRow(b, first),
  };
  counterexample.differentOutputs = outputs.filter(
    (name) => counterexample.left[name] !== counterexample.right[name],
  );
  return { status: 'FAIL', checked: first.toString(2).length, counterexample };
}

/** Compare every input assignment of two scalar combinational Logic IR modules. */
export function compareLogic(left, right) {
  let side = 'left';
  try {
    const graphs = [];
    for (const ir of [left, right]) {
      for (const key of ['ports', 'nodes']) {
        const field = ir && Object.getOwnPropertyDescriptor(ir, key)?.value;
        if (Array.isArray(field) && field.length > MAX_ENTRIES)
          return { status: 'UNKNOWN', checked: 0, reason: 'BUDGET_EXCEEDED', side };
      }
      graphs.push(prepare(ir));
      side = 'right';
    }
    return compare(...graphs);
  } catch (error) {
    if (error instanceof LogicIRError)
      return { status: 'UNSUPPORTED', checked: 0, reason: error.code, path: error.path, side };
    throw error;
  }
}
