import { topologicalNodes } from '../logic/index.js';
import { isKeyword } from './verilog-keywords.js';

function identifier(label) {
  const plain = label.replace(/[^a-zA-Z0-9_$]/g, '_');
  return isKeyword(plain) || /^[0-9$]/.test(plain) ? '_' + plain : plain;
}

function nameTable(labels, reserved = new Set()) {
  // Reserve valid spellings before mapping e.g. U1.A to U1_A.
  const used = new Set([...reserved, ...labels.filter((s) => identifier(s) === s)]);
  const next = new Map();
  const names = new Map();
  for (const label of labels) {
    const base = identifier(label);
    let name = base;
    if (base !== label || reserved.has(base)) {
      let n = next.get(base) ?? 1;
      while (used.has(name)) name = base + '_' + n++;
      next.set(base, n);
      used.add(name);
    }
    names.set(label, name);
  }
  return names;
}

export function driver(style, op, name, args) {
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

// Recover a packed interface only if every scalar port occurs exactly once
// at its original index. Never interpolate bit names or range strings from a map.
function packPorts(ports, buses) {
  const remaining = new Map(ports.map((p) => [p.name, p.direction]));
  const groups = [];
  const index = (n) => Number.isInteger(n) && n >= 0 && n <= 65535;
  for (const [name, { left, right, width, direction, bits }] of Object.entries(buses)) {
    if (direction === 'wire') continue;
    const scalar = left === null && right === null;
    if (
      !/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(name) ||
      isKeyword(name) ||
      !['input', 'output'].includes(direction) ||
      (!scalar && (!index(left) || !index(right))) ||
      width !== (scalar ? 1 : Math.abs(left - right) + 1) ||
      width > 256 ||
      !Array.isArray(bits) ||
      bits.length !== width
    )
      throw Error('Invalid port range ' + name);
    const refs = [];
    for (let i = 0; i < width; i++) {
      const n = scalar ? null : left + i * Math.sign(right - left);
      const id = scalar ? name : name + '_' + n;
      if (bits[i].name !== id || bits[i].index !== n || remaining.get(id) !== direction)
        throw Error('Invalid port binding ' + id);
      remaining.delete(id);
      refs.push([id, scalar ? name : name + '[' + n + ']']);
    }
    const range = scalar ? '' : '[' + left + ':' + right + '] ';
    groups.push({ name, direction, range, refs });
  }
  if (remaining.size) throw Error('Incomplete packed interface');
  return groups;
}

/** Generate one Verilog-2005 module and a 1-based source map. No tool execution. */
export function emitVerilog(logic, { style = 'assign', buses } = {}) {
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
  const groups = buses === undefined ? null : packPorts(ports, buses);
  const ids = live.map((n) => n.id);
  const names = groups
    ? nameTable(ids, new Set([...groups.map((g) => g.name), ...ports.map((p) => p.name)]))
    : nameTable([...ports.map((p) => p.name), ...ids]);
  const moduleName = identifier(logic.module);
  const lines = [`module ${moduleName}(`];
  const portMap = Object.create(null);
  const nodes = Object.create(null);
  const declarations =
    groups ??
    ports.map((p) => ({
      direction: p.direction,
      name: names.get(p.name),
      range: '',
      refs: [[p.name, names.get(p.name)]],
    }));
  for (const [i, port] of declarations.entries()) {
    const comma = i + 1 < declarations.length ? ',' : '';
    const line = lines.push(`  ${port.direction} wire ${port.range}${port.name}${comma}`);
    for (const [id, name] of port.refs) {
      names.set(id, name);
      portMap[id] = { name, line };
    }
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
