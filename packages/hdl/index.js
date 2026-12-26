import { topologicalNodes } from '../logic/index.js';

// Verilog-2005 (IEEE 1364, Annex B). Emit only simple identifiers, never
// interpolate raw net labels into declarations, escaped names, or comments.
const keywords = new Set(
  `always and assign automatic begin buf bufif0 bufif1 case casex casez cell cmos
  config deassign default defparam design disable edge else end endcase endconfig
  endfunction endgenerate endmodule endprimitive endspecify endtable endtask event
  for force forever fork function generate genvar highz0 highz1 if ifnone incdir
  include initial inout input instance integer join large liblist library localparam
  macromodule medium module nand negedge nmos nor noshowcancelled not notif0 notif1
  or output parameter pmos posedge primitive pull0 pull1 pulldown pullup
  pulsestyle_onevent pulsestyle_ondetect rcmos real realtime reg release repeat
  rnmos rpmos rtran rtranif0 rtranif1 scalared showcancelled signed small specify
  specparam strong0 strong1 supply0 supply1 table task time tran tranif0 tranif1
  tri tri0 tri1 triand trior trireg unsigned use uwire vectored wait wand weak0
  weak1 while wire wor xnor xor`.split(/\s+/),
);

function identifier(label) {
  const plain = label.replace(/[^a-zA-Z0-9_$]/g, '_');
  return keywords.has(plain) || /^[0-9$]/.test(plain) ? '_' + plain : plain;
}

function nameTable(labels) {
  // Reserve valid spellings before mapping e.g. U1.A to U1_A.
  const used = new Set(labels.filter((s) => identifier(s) === s));
  const next = new Map();
  const names = new Map();
  for (const label of labels) {
    const base = identifier(label);
    let name = base;
    if (base !== label) {
      let n = next.get(base) ?? 1;
      while (used.has(name)) name = base + '_' + n++;
      next.set(base, n);
      used.add(name);
    }
    names.set(label, name);
  }
  return names;
}

function driver(style, op, name, args) {
  if (op === 'zero' || op === 'one') return `assign ${name} = 1'b${op === 'zero' ? 0 : 1};`;
  if (style === 'structural') return `${op} (${[name, ...args].join(', ')});`;
  const [a, b] = args;
  const expr = {
    not: `~${a}`,
    and: `${a} & ${b}`,
    nand: `~(${a} & ${b})`,
    or: `${a} | ${b}`,
    nor: `~(${a} | ${b})`,
    xor: `${a} ^ ${b}`,
  };
  return `assign ${name} = ${expr[op]};`;
}

/** Generate one Verilog-2005 module and a 1-based source map. No tool execution. */
export function emitVerilog(logic, { style = 'assign' } = {}) {
  if (style !== 'assign' && style !== 'structural') throw new TypeError('Invalid Verilog style');
  const sorted = topologicalNodes(logic);
  const ports = [...logic.ports].sort((a, b) => {
    if (a.direction !== b.direction) return a.direction === 'input' ? -1 : 1;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });
  const outputs = ports.filter((p) => p.direction === 'output');
  // Validate the entire IR first. Omit unused hardware only at emission time.
  const needed = new Set(outputs.map((p) => p.source));
  for (let i = sorted.length - 1; i >= 0; i--) {
    const { id, args } = sorted[i];
    if (needed.has(id)) for (const arg of args) needed.add(arg);
  }
  const live = sorted.filter((n) => needed.has(n.id));
  const omittedNodeIds = sorted.filter((n) => !needed.has(n.id)).map((n) => n.id);
  const names = nameTable([...ports.map((p) => p.name), ...live.map((n) => n.id)]);
  const moduleName = identifier(logic.module);
  const lines = [`module ${moduleName}(`];
  const portMap = Object.create(null);
  const nodes = Object.create(null);
  for (const [i, port] of ports.entries()) {
    const name = names.get(port.name);
    const comma = i + 1 < ports.length ? ',' : '';
    const line = lines.push(`  ${port.direction} wire ${name}${comma}`);
    portMap[port.name] = { name, line };
  }
  lines.push(');');
  for (const { id } of live) lines.push(`  wire ${names.get(id)};`);
  for (const node of live) {
    const name = names.get(node.id);
    const args = node.args.map((id) => names.get(id));
    const line = lines.push('  ' + driver(style, node.op, name, args));
    nodes[node.id] = { name, line, args };
  }
  for (const { name, source } of outputs) {
    const port = portMap[name];
    port.driverLine = lines.push(`  assign ${port.name} = ${names.get(source)};`);
  }
  lines.push('endmodule', '');
  return { source: lines.join('\n'), moduleName, ports: portMap, nodes, omittedNodeIds };
}
