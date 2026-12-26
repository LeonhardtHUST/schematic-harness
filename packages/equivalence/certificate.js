import { topologicalNodes } from '../logic/index.js';
import { dataKeys, record } from '../logic/data.js';

// Bounded Shannon expansion. Partial values stay internal to this checker,
// never enter Logic IR, and never count as a matching output.
export const certificateFormat = 'logic-cover/1.0';
const maxNodes = 4095;
const maxWork = 2_000_000;

function gates(graph, ordered, inputs, outputs) {
  const indices = new Map(graph.nodes.map((node, i) => [node.id, i]));
  const wires = new Map(inputs.map((id, i) => [id, i]));
  const deps = inputs.map((_, i) => 1n << BigInt(i));
  const code = [];
  for (const { id, op, args } of ordered) {
    const [a, b] = args.map((x) => wires.get(x));
    code.push([op, a, b]);
    wires.set(id, deps.length);
    deps.push((deps[a] ?? 0n) | (deps[b] ?? 0n));
  }
  const ports = new Map(
    graph.ports.filter((p) => p.direction === 'output').map((p) => [p.name, p.source]),
  );
  const roots = outputs.map((name) => wires.get(ports.get(name)));
  return {
    code,
    roots,
    support: roots.map((i) => deps[i]),
    order: ordered.map((n) => indices.get(n.id)),
  };
}
function run({ code, roots }, assigned) {
  const values = assigned.slice();
  for (const [op, x, y] of code) {
    const a = values[x],
      b = values[y];
    let v;
    switch (op) {
      case 'zero':
        v = 0;
        break;
      case 'one':
        v = 1;
        break;
      case 'not':
        if (a !== undefined) v = 1 - a;
        break;
      case 'and':
      case 'nand':
        if (a === 0 || b === 0) v = 0;
        else if (a === 1 && b === 1) v = 1;
        if (op === 'nand' && v !== undefined) v = 1 - v;
        break;
      case 'or':
      case 'nor':
        if (a === 1 || b === 1) v = 1;
        else if (a === 0 && b === 0) v = 0;
        if (op === 'nor' && v !== undefined) v = 1 - v;
        break;
      case 'xor':
        if (a !== undefined && b !== undefined) v = a ^ b;
        break;
      default:
        throw Error('Unknown gate');
    }
    values.push(v);
  }
  return roots.map((i) => values[i]);
}
const same = (a, b) =>
  Array.isArray(a) && a.length === b.length && b.every((v, i) => Object.hasOwn(a, i) && a[i] === v);
function solve(left, right, proof) {
  const unknown = (reason) => ({ status: 'UNKNOWN', reason });
  const budget = () => unknown('CERTIFICATE_BUDGET_EXCEEDED');
  const bad = () => unknown('CERTIFICATE_INVALID');
  for (const graph of [left, right]) {
    for (const field of ['ports', 'nodes']) {
      const value = Object.getOwnPropertyDescriptor(graph, field)?.value;
      if (!Array.isArray(value)) return bad();
      if (value.length > 2048) return budget();
    }
  }
  const lhs = topologicalNodes(left),
    rhs = topologicalNodes(right);
  const names = (graph, dir) =>
    graph.ports
      .filter((p) => p.direction === dir)
      .map((p) => p.name)
      .sort();
  const inputs = names(left, 'input'),
    outputs = names(left, 'output');
  if (!same(inputs, names(right, 'input')) || !same(outputs, names(right, 'output'))) return bad();
  if (inputs.length > 64 || outputs.length > 256) return budget();
  const l = gates(left, lhs, inputs, outputs),
    r = gates(right, rhs, inputs, outputs);
  const generating = proof === null;
  if (!generating) {
    const fields = ['inputs', 'outputs', 'left', 'right', 'tree'];
    record(proof, 'certificate', ['format', ...fields]);
    for (const name of fields) {
      if (!Array.isArray(proof[name]) || proof[name].length > maxNodes) return bad();
      dataKeys(proof[name], name, true);
    }
    if (
      proof.format !== certificateFormat ||
      !same(proof.inputs, inputs) ||
      !same(proof.outputs, outputs) ||
      !same(proof.left, l.order) ||
      !same(proof.right, r.order)
    )
      return bad();
  }
  const assigned = Array(inputs.length).fill(undefined);
  const tree = [];
  let leaves = 0,
    depth = 0;
  const cost = inputs.length + l.code.length + r.code.length + 2 * outputs.length;
  function visit(level) {
    if (tree.length >= maxNodes || (tree.length + 1) * cost > maxWork) return budget();
    const a = run(l, assigned),
      b = run(r, assigned);
    let unresolved = -1;
    for (let i = 0; i < a.length; i++) {
      if (a[i] === undefined || b[i] === undefined) {
        if (unresolved === -1) unresolved = i;
      } else if (a[i] !== b[i]) return unknown('CERTIFICATE_CONTRADICTION');
    }
    let step = 0;
    if (generating) {
      if (unresolved !== -1) {
        const mask = l.support[unresolved] | r.support[unresolved];
        step =
          1 + assigned.findIndex((v, i) => v === undefined && (mask & (1n << BigInt(i))) !== 0n);
        if (step === 0) return bad();
      }
    } else {
      if (!Object.hasOwn(proof.tree, tree.length)) return bad();
      step = proof.tree[tree.length];
      if (!Number.isInteger(step) || step < 0 || step > inputs.length) return bad();
    }
    tree.push(step);
    if (step === 0) {
      if (unresolved !== -1) return bad();
      leaves++;
      depth = Math.max(depth, level);
      return null;
    }
    if (assigned[step - 1] !== undefined) return bad();
    for (const bit of [0, 1]) {
      assigned[step - 1] = bit;
      const error = visit(level + 1);
      if (error) return error;
    }
    assigned[step - 1] = undefined;
    return null;
  }
  const error = visit(0);
  if (error) return error;
  if (!generating && tree.length !== proof.tree.length) return bad();
  return {
    status: 'PASS',
    leaves,
    depth,
    certificate: {
      format: certificateFormat,
      inputs,
      outputs,
      left: l.order,
      right: r.order,
      tree,
    },
  };
}

export function buildCertificate(left, right) {
  try {
    return solve(left, right, null);
  } catch {
    return { status: 'UNKNOWN', reason: 'CERTIFICATE_INVALID' };
  }
}

export function replayCertificate(left, right, proof) {
  if (!proof) return { status: 'UNKNOWN', reason: 'CERTIFICATE_INVALID' };
  try {
    const result = solve(left, right, proof);
    if (result.status !== 'PASS') return result;
    return { status: 'PASS', leaves: result.leaves, depth: result.depth };
  } catch {
    return { status: 'UNKNOWN', reason: 'CERTIFICATE_INVALID' };
  }
}
