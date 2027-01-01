import { dataKeys } from '../logic/data.js';
import { topologicalNodes } from '../logic/index.js';
import { packedBits } from '../logic/packed-bits.js';
import { validateSequentialVector } from '../logic/sequential-vector.js';
import { evaluate, bounded, readConstant, readParameters, parseParameters } from './parameters.js';
import { tokenizeVerilog, VerilogError } from './read-verilog.js';
import { readSequential, validSequentialName } from './sequential.js';

function fail(token, message) {
  throw new VerilogError('SEQUENTIAL_HIERARCHY', token, message);
}

function reader(tokens, pos = 0) {
  const peek = () => tokens[pos];
  const take = () => tokens[pos++];
  const accept = (s) => peek().text === s && take();
  const expect = (s) => accept(s) || fail(peek(), 'expected ' + s);
  const id = () =>
    validSequentialName(peek().text) ? take() : fail(peek(), 'expected identifier');
  return { peek, take, accept, expect, id, position: () => pos };
}

// Both the server and the open-document verifier use this register order.
export function readTemporalDesign({ source, top, params, kind }) {
  const parameters = parseParameters(params);
  if (kind === 'composition') return readSequentialHierarchy(source, { top, parameters });
  const parsed = readSequential(source, { vector: true, parameters });
  parsed.ir.core.logic.nodes = topologicalNodes(parsed.ir.core.logic);
  return parsed;
}

// Structural modules connect whole buses. Only the stateful leaves
// contain always_ff, and readSequential checks each specialization.
export function readSequentialHierarchy(source, { top, parameters = {} } = {}) {
  const tokens = tokenizeVerilog(source, { sequential: true, ranges: true, hierarchy: true });
  const modules = new Map();
  const { peek, take, expect, id, position } = reader(tokens);
  while (peek().text) {
    const first = expect('module');
    const m = id();
    if (modules.has(m.text)) fail(m, 'duplicate module');
    if (modules.size >= 128) fail(m, 'module definition limit exceeded');
    const start = position();
    let stateful = false;
    while (peek().text && peek().text !== 'endmodule' && peek().text !== 'module') {
      if (take().text === 'always_ff') stateful = true;
    }
    const end = expect('endmodule');
    modules.set(m.text, { first, start, end, stateful });
  }
  if (!modules.has(top)) fail(tokens[0], 'unknown or missing top module');
  const used = new Set([top]);
  const ctx = { source, tokens, modules, used, expandedChars: 0, count: 0 };
  const result = instantiate(ctx, top, parameters, top, [top]);
  if (used.size !== modules.size) fail(modules.get(top).first, 'unused module');
  return result;
}

// Bound expansion across the whole design. A module may be reused by
// siblings, but never instantiated again on its own ancestor path.
function instantiate(ctx, top, parameters, prefix, ancestors) {
  const { source, tokens, modules, used } = ctx;
  const shell = modules.get(top);
  const { peek, take, accept, expect, id } = reader(tokens, shell.start);
  const definitions = new Map(),
    env = new Map();
  const constant = () => readConstant(peek, take, (key) => definitions.has(key));
  const size = () => evaluate(constant(), env);
  readParameters(
    accept,
    expect,
    peek,
    () => {
      const t = id();
      if (definitions.has(t.text) || definitions.size >= 128) fail(t, 'invalid parameter list');
      return t;
    },
    constant,
    definitions,
  );
  for (const key of dataKeys(parameters, 'parameters')) {
    if (!definitions.has(key)) fail(shell.first, 'unknown parameter ' + key);
    bounded(parameters[key], shell.first);
  }
  for (const [key, expr] of definitions)
    env.set(key, Object.hasOwn(parameters, key) ? parameters[key] : evaluate(expr, env));

  const scope = new Set(env.keys()),
    nets = new Map(),
    bits = new Set(),
    ports = [];
  function reserve(token) {
    if (scope.has(token.text)) fail(token, 'duplicate name ' + token.text);
    scope.add(token.text);
    return token.text;
  }
  function range() {
    if (!accept('[')) return { left: null, right: null, width: 1 };
    const left = size();
    expect(':');
    const right = size();
    const width = Math.abs(left - right) + 1;
    if (width > 256) fail(peek(), 'width exceeds 256');
    expect(']');
    return { left, right, width };
  }
  function declare(direction, shape) {
    const t = id(),
      name = reserve(t);
    const bus = { name, direction, ...shape, bits: packedBits(name, shape.left, shape.right) };
    if (name.startsWith('__reg_')) fail(t, 'reserved signal ' + name);
    for (const bit of bus.bits) {
      if (bits.has(bit.name) || bits.size >= 4096) fail(t, 'ambiguous name or too many bits');
      bits.add(bit.name);
    }
    nets.set(name, bus);
    if (direction !== 'wire') ports.push(bus);
  }
  expect('(');
  let dir, shape;
  do {
    if (peek().text === 'input' || peek().text === 'output') {
      dir = take().text;
      expect('logic');
      shape = range();
    }
    if (!dir) fail(peek(), 'expected input or output');
    declare(dir, shape);
  } while (accept(','));
  expect(')');
  expect(';');
  while (accept('logic')) {
    const r = range();
    do declare('wire', r);
    while (accept(','));
    expect(';');
  }
  if (!ports.some((p) => p.direction === 'output')) fail(shell.first, 'missing output');
  function bindings(value) {
    const result = new Map();
    expect('(');
    do {
      expect('.');
      const t = id();
      if (result.has(t.text)) fail(t, 'duplicate binding ' + t.text);
      expect('(');
      result.set(t.text, value());
      expect(')');
    } while (accept(','));
    expect(')');
    return result;
  }
  const state = [],
    registers = [],
    nodes = [],
    instances = [];
  const data = new Set(),
    drivers = new Map();
  let clock, reset;
  while (!accept('endmodule')) {
    const start = id(),
      module = start.text,
      leaf = modules.get(module);
    if (!leaf || ancestors.includes(module)) fail(start, 'unknown or recursive module ' + module);
    used.add(module);
    ctx.expandedChars += leaf.end.endOffset - leaf.first.offset;
    if (++ctx.count > 128 || ctx.expandedChars > 4_194_304 || ancestors.length > 16)
      fail(start, 'instance budget exceeded');
    const params = accept('#') ? Object.fromEntries(bindings(size)) : {};
    const name = reserve(id());
    const path = prefix + '.' + name;
    const wires = bindings(() => id().text);
    expect(';');
    const at = { ...start, instancePath: path };
    let child;
    try {
      if (leaf.stateful) {
        child = readSequential(source.slice(leaf.first.offset, leaf.end.endOffset), {
          vector: true,
          parameters: params,
        });
      } else {
        child = instantiate(ctx, module, params, path, [...ancestors, module]);
      }
    } catch (error) {
      if (error.instancePath) throw error;
      fail(at, path + ' in module ' + module + ': ' + error.message);
    }
    const { ir } = child;
    const core = ir.core;
    if (wires.size !== ir.ports.length) fail(at, 'expected every named port once');
    const names = new Map();
    for (const p of ir.ports) {
      const bound = nets.get(wires.get(p.name));
      if (!bound || bound.width !== p.width)
        fail(at, 'unbound port or width mismatch at ' + p.name);
      if (p.name === core.clock.name || p.name === core.reset.name) {
        if (bound.left !== null || bound.direction !== 'input')
          fail(at, 'expected scalar control input');
      } else data.add(bound.name);
      if (p.direction === 'output' && bound.direction === 'input') fail(at, 'cannot drive input');
      p.bits.forEach((bit, i) => names.set(bit.name, bound.bits[i].name));
    }
    const clk = wires.get(core.clock.name),
      rst = wires.get(core.reset.name);
    clock ??= { ...core.clock, name: clk };
    reset ??= { ...core.reset, name: rst };
    if (
      clk === rst ||
      clk !== clock.name ||
      rst !== reset.name ||
      core.clock.edge !== clock.edge ||
      core.reset.active !== reset.active ||
      core.reset.kind !== reset.kind ||
      data.has(clk) ||
      data.has(rst)
    )
      fail(at, 'expected a common clock and reset isolated from data');
    const local = (key) => name + '__' + key;
    const startIndex = registers.length;
    for (const bus of ir.state) {
      const key = local(bus.name);
      if (key.length > 128 || scope.has(key)) fail(at, 'invalid private register name ' + key);
      scope.add(key);
      const group = { ...bus, name: key, bits: packedBits(key, bus.left, bus.right) };
      state.push(group);
      for (const bit of group.bits) {
        const reg = core.registers[registers.length - startIndex];
        const next = local(reg.next);
        if (bits.has(bit.name) || bits.has(next)) fail(at, 'private state bit collision');
        bits.add(bit.name);
        bits.add(next);
        names.set(reg.name, bit.name);
        names.set(reg.next, next);
        registers.push({ name: bit.name, next, reset: reg.reset });
      }
    }
    if (registers.length > 4096 || nodes.length + core.logic.nodes.length > 64000)
      fail(at, 'expanded graph too large');
    for (const node of core.logic.nodes) names.set(node.id, local(node.id));
    for (const node of core.logic.nodes) {
      const key = names.get(node.id);
      if (bits.has(key)) fail(at, 'private gate collision');
      bits.add(key);
      nodes.push({ id: key, op: node.op, args: node.args.map((arg) => names.get(arg)) });
    }
    for (const p of core.logic.ports)
      if (p.direction === 'output') {
        const target = names.get(p.name);
        if (drivers.has(target)) fail(at, 'multiple drivers for ' + target);
        drivers.set(target, names.get(p.source));
      }
    instances.push({
      path,
      module,
      parameters: child.parameters ?? {},
      connections: Object.fromEntries(wires),
      state: registers.slice(startIndex).map((r) => r.name),
    });
    // Parent rows name all state below this scope. Each descendant keeps
    // its local port bindings and receives the full path on the state bits.
    for (const sub of child.instances ?? []) {
      instances.push({ ...sub, state: sub.state.map(local) });
    }
  }
  if (!instances.length) fail(shell.first, 'missing instance');
  for (const bus of nets.values())
    if (bus.direction !== 'input')
      for (const bit of bus.bits)
        if (!drivers.has(bit.name)) fail(shell.first, 'undriven ' + bit.name);

  // Chase all public aliases, including dead wires. A feedback path crossing
  // a Q input stops there, before the corresponding D driver is evaluated.
  function resolve(key) {
    const path = new Set();
    while (drivers.has(key)) {
      if (path.has(key)) fail(shell.first, 'combinational alias cycle');
      path.add(key);
      key = drivers.get(key);
    }
    for (const id of path) drivers.set(id, key);
    return key;
  }
  for (const id of drivers.keys()) resolve(id);
  for (const node of nodes) node.args = node.args.map(resolve);
  const logic = { ir_version: 'logic-ir/1.0', module: top, ports: [], nodes };
  function port(name, direction) {
    const p = { name, direction, width: 1 };
    if (direction === 'output') p.source = resolve(name);
    logic.ports.push(p);
  }
  const portOrder = [];
  for (const bus of ports)
    for (const bit of bus.bits) {
      portOrder.push(bit.name);
      if (bit.name !== clock.name && bit.name !== reset.name) port(bit.name, bus.direction);
    }
  for (const reg of registers) {
    port(reg.name, 'input');
    port(reg.next, 'output');
  }
  logic.nodes = topologicalNodes(logic);
  const core = { ir_version: 'sequential-ir/1.0', clock, reset, portOrder, registers, logic };
  const ir = validateSequentialVector({ ir_version: 'sequential-vector/1.0', ports, state, core });
  return { ir, instances, parameters: Object.fromEntries(env) };
}
