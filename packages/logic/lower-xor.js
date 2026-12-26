import { topologicalNodes, validateLogicIR } from './index.js';

// Keep every original name. The witness records which local slots the three
// fresh wires implement. Lean rechecks this against both unmodified graphs.
export function lowerXor(ir) {
  const ordered = topologicalNodes(ir);
  const occupied = new Set([...ir.ports.map((p) => p.name), ...ordered.map((n) => n.id)]);
  const nodes = [];
  const witness = [];
  function fresh(base) {
    let name = base;
    let n = 0;
    while (occupied.has(name)) name = base + '_' + ++n;
    occupied.add(name);
    return name;
  }
  function nand(id, x, y) {
    nodes.push({ id, op: 'nand', args: [x, y] });
  }
  for (const node of ordered) {
    if (node.op !== 'xor') {
      nodes.push(structuredClone(node));
      continue;
    }
    const {
      id,
      args: [x, y],
    } = node;
    const wires = [1, 2, 3].map((i) => fresh(id + '_nand' + i));
    const [both, left, right] = wires;
    nand(both, x, y);
    nand(left, x, both);
    nand(right, y, both);
    nand(id, left, right);
    witness.push({ id, wires });
  }
  const source = { ...structuredClone(ir), nodes: structuredClone(ordered) };
  const target = validateLogicIR({ ...ir, ports: structuredClone(ir.ports), nodes });
  return { source, target, witness };
}
