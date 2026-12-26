import { evaluateLogic } from '../logic/index.js';
import { compareLogic } from './index.js';

function index(graph) {
  const inputs = new Map(),
    outputs = new Map();
  for (const port of graph.ports)
    (port.direction === 'input' ? inputs : outputs).set(port.name, port);
  return { inputs, outputs, drivers: new Map(graph.nodes.map((n) => [n.id, n])) };
}

// Only invoked on validated, aligned cuts. The entire cut includes a fresh
// output for each D wire, including state unobservable at the external pins.
// Each reduced pair must have the union of both supports as its input domain.
export function compareCones(left, right) {
  const a = index(left),
    b = index(right);
  let checked = 0,
    completed = 0,
    remaining = 100_000,
    bitBudget = 32 * 1024 * 1024;
  const result = (status, extra = {}) => ({
    status,
    method: 'output-cones',
    checked,
    completed,
    ...extra,
  });
  const unknown = () => result('UNKNOWN', { reason: 'BUDGET_EXCEEDED' });
  for (const table of ['inputs', 'outputs'])
    if (a[table].size !== b[table].size || [...a[table].keys()].some((name) => !b[table].has(name)))
      return result('UNSUPPORTED', { reason: 'INTERFACE_MISMATCH' });
  function cone(graph, name, support) {
    const stack = [graph.outputs.get(name).source];
    const visited = new Set();
    const nodes = [];
    while (stack.length) {
      const key = stack.pop();
      if (visited.has(key)) continue;
      visited.add(key);
      if (--remaining < 0) return;
      if (graph.inputs.has(key)) {
        support.add(key);
        if (support.size > 16) return;
      } else {
        const n = graph.drivers.get(key);
        nodes.push(n);
        stack.push(...n.args);
      }
    }
    return nodes;
  }
  for (const name of [...a.outputs.keys()].sort()) {
    const support = new Set();
    const x = cone(a, name, support),
      y = cone(b, name, support);
    if (!x || !y) return unknown();
    const rows = 2 ** support.size;
    bitBudget -= rows * (support.size + 2 + x.length + y.length);
    if (bitBudget < 0) return unknown();
    const inputs = [...support].map((k) => a.inputs.get(k));
    const pair = compareLogic(
      { ...left, nodes: x, ports: [...inputs, a.outputs.get(name)] },
      { ...right, nodes: y, ports: [...inputs, b.outputs.get(name)] },
    );
    checked += pair.checked;
    if (pair.status === 'FAIL') {
      // Ground omitted pins and independently replay the full graphs. Never
      // expose a partial assignment as a counterexample to the original IR.
      const pins = {
        ...Object.fromEntries([...a.inputs.keys()].map((k) => [k, 0])),
        ...pair.counterexample.inputs,
      };
      const l = evaluateLogic(left, pins),
        r = evaluateLogic(right, pins);
      if (l[name] === r[name])
        return result('UNKNOWN', { reason: 'COUNTEREXAMPLE_REPLAY_MISMATCH' });
      const differentOutputs = [...a.outputs.keys()].filter((k) => l[k] !== r[k]).sort();
      return result('FAIL', {
        counterexample: { inputs: pins, left: l, right: r, differentOutputs },
      });
    }
    if (pair.status !== 'PASS') return result(pair.status, { reason: pair.reason });
    completed++;
  }
  return result('PASS');
}
