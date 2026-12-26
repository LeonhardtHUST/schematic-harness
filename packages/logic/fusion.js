import { topologicalNodes, validateLogicIR } from './index.js';

// A signal is observable at every consumer pin and at each module output.
// Delay an eligible AND until its sole consumer, so the serialized proof
// input is still a topological schedule of exactly the original graph.
export function fuseAndNot(ir) {
  const ordered = topologicalNodes(ir);
  const uses = new Map();
  const count = (id) => uses.set(id, (uses.get(id) ?? 0) + 1);
  for (const { args } of ordered) args.forEach(count);
  for (const p of ir.ports) if (p.direction === 'output') count(p.source);

  const drivers = new Map(ordered.map((n) => [n.id, n]));
  const deferred = new Map();
  for (const { op, args } of ordered) {
    const id = args[0];
    if (op === 'not' && uses.get(id) === 1 && drivers.get(id)?.op === 'and')
      deferred.set(id, drivers.get(id));
  }

  const source = { ...ir, nodes: [] };
  const target = { ...ir, nodes: [] };
  const witness = [];
  for (const node of ordered) {
    if (deferred.has(node.id)) continue;
    const and = deferred.get(node.args[0]);
    if (and) {
      source.nodes.push(and);
      witness.push({ removed: and.id, kept: node.id });
      target.nodes.push({ id: node.id, op: 'nand', args: and.args });
    } else target.nodes.push(node);
    source.nodes.push(node);
  }
  validateLogicIR(target);
  return { source: structuredClone(source), target: structuredClone(target), witness };
}
