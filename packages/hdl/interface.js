// Schematic net names need not be Verilog identifiers. Compare the *port*
// names in the emitted namespace, reserving a separate namespace for gates
// (including omitted gates) so a renamed input cannot shadow a node.
export function atInterface({ logic, ports }) {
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
