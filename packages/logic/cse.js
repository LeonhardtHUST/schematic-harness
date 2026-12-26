import { topologicalNodes, validateLogicIR } from './index.js';
import { validateSequentialIR } from './sequential.js';
import { checkScheduleBudget } from './schedule.js';

// Only these operations accept swapped operands. Values are structural tuples,
// never concatenated identifiers or truth-table samples.
const commutative = new Set(['and', 'nand', 'or', 'nor', 'xor']);
function key(op, args) {
  return JSON.stringify([op, ...(commutative.has(op) ? args.toSorted() : args)]);
}

export function eliminateCommonExpressions(logic) {
  const ordered = topologicalNodes(logic);
  checkScheduleBudget(logic, true);
  const source = structuredClone({ ...logic, nodes: ordered });
  const table = new Map();
  const rename = new Map();
  const nodes = [];
  const aliases = [];
  const resolve = (id) => rename.get(id) ?? id;
  for (const node of source.nodes) {
    const { op, id } = node;
    const args = node.args.map(resolve);
    const signature = key(op, args);
    if (table.has(signature)) {
      const kept = table.get(signature);
      rename.set(id, kept);
      aliases.push({ removed: id, kept });
    } else {
      table.set(signature, id);
      nodes.push({ id, op, args });
    }
  }
  // Keep each port, including repeated observations and every register D.
  // Never identify inputs: two Qs remain distinct even with a common D.
  const ports = source.ports.map((p) =>
    p.direction === 'input' ? { ...p } : { ...p, source: resolve(p.source) },
  );
  const target = validateLogicIR({ ...source, ports, nodes });
  checkScheduleBudget(target, true);
  return { source, target, aliases };
}

export function eliminateSequential(ir) {
  validateSequentialIR(ir);
  const { source, target, aliases } = eliminateCommonExpressions(ir.logic);
  const wrap = (logic) => validateSequentialIR({ ...structuredClone(ir), logic });
  return { source: wrap(source), target: wrap(target), aliases };
}

// Match freshly named HDL nodes back to the reduced graph without trusting
// an emitter name map. Resolve only preceding gates in the readback graph.
export function matchReadback(target, readback) {
  const kept = topologicalNodes(target);
  const emitted = topologicalNodes(readback);
  checkScheduleBudget(readback, true);
  const classes = new Map(kept.map(({ op, id, args }) => [key(op, args), id]));
  if (classes.size !== kept.length) throw Error('Expected a reduced target');
  const names = new Map();
  const inputs = new Set(target.ports.filter((p) => p.direction === 'input').map((p) => p.name));
  const resolve = (name) => {
    if (inputs.has(name)) return name;
    if (!names.has(name)) throw Error('Unmatched readback input');
    return names.get(name);
  };
  for (const { op, id, args } of emitted) {
    const sig = key(op, args.map(resolve));
    if (!classes.has(sig)) throw Error('Unmatched readback instruction');
    names.set(id, classes.get(sig));
    classes.delete(sig);
  }
  return Array.from(names, ([emitted, kept]) => ({ emitted, kept }));
}
