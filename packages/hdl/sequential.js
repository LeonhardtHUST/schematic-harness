import { topologicalNodes } from '../logic/index.js';
import { sequentialInterface, validateSequentialIR } from '../logic/sequential.js';
import { driver } from './index.js';
import { VerilogError, readScalarTokens, tokenizeVerilog } from './read-verilog.js';
import { isKeyword } from './verilog-keywords.js';
import { sequentialBuses } from './sequential-buses.js';
import { bitLabel, validateSequentialVector } from '../logic/sequential-vector.js';
import { dataKeys } from '../logic/data.js';
import { bounded, evaluate, readConstant, readParameters } from './parameters.js';

const reserved = new Set(
  `accept_on alias always_comb always_ff always_latch assert assume
  before bind bins binsof bit break byte checker chandle class clocking const constraint context
  continue cover covergroup coverpoint cross dist do endchecker endclass endclocking endgroup
  endinterface endpackage endprogram endproperty endsequence enum eventually expect export extends
  extern final first_match foreach forkjoin global iff ignore_bins illegal_bins implements implies
  import inside int interconnect interface intersect join_any join_none let local logic longint
  matches modport nettype new nexttime null package packed priority program property protected
  pure rand randc randcase randsequence ref reject_on restrict return s_always s_eventually
  s_nexttime s_until s_until_with sequence shortint shortreal soft solve static string strong struct
  super sync_accept_on sync_reject_on tagged this throughout timeprecision timeunit type typedef
  union unique unique0 until until_with untyped var virtual void wait_order weak wildcard with within`.split(
    /\s+/,
  ),
);
function valid(name) {
  return (
    name.length <= 128 &&
    /^[a-zA-Z_][a-zA-Z_0-9]*$/.test(name) &&
    !isKeyword(name) &&
    !reserved.has(name)
  );
}
export { valid as validSequentialName };
function freshNames(used) {
  let index = 0;
  return () => {
    let name;
    do name = '_seq' + index++;
    while (used.has(name));
    return name;
  };
}

// One always_ff block with total, simultaneous writes. Specialize packed
// ranges before splitting lanes, retaining locations in the original source.
export function readSequential(source, { vector = false, parameters = {} } = {}) {
  const tokens = tokenizeVerilog(source, { sequential: true, ranges: vector, hierarchy: vector });
  let pos = 0;
  const peek = () => tokens[pos];
  const take = () => tokens[pos++];
  const fail = (msg, token = peek()) => {
    throw new VerilogError('SEQUENTIAL_SUBSET', token, msg);
  };
  function accept(value) {
    if (peek().text !== value) return false;
    return take();
  }
  function expect(value) {
    return accept(value) || fail('expected ' + value);
  }
  function id() {
    if (!valid(peek().text)) fail('expected simple SystemVerilog identifier');
    return tokens[pos++];
  }
  expect('module');
  const module = id();
  const definitions = new Map(),
    env = new Map();
  function parameter() {
    const token = id();
    if (definitions.has(token.text)) fail('duplicate parameter ' + token.text, token);
    if (definitions.size >= 128) fail('too many module parameters', token);
    return token;
  }
  const constant = () => readConstant(peek, take, (key) => definitions.has(key));
  if (vector) readParameters(accept, expect, peek, parameter, constant, definitions);
  for (const key of dataKeys(parameters, 'parameters')) {
    if (!definitions.has(key)) fail('unknown parameter ' + key, module);
    bounded(parameters[key], module);
  }
  for (const [key, expr] of definitions)
    env.set(key, Object.hasOwn(parameters, key) ? parameters[key] : evaluate(expr, env));
  const buses = vector
    ? sequentialBuses({
        peek,
        accept,
        expect,
        fail,
        id,
        take,
        indexValue: () => evaluate(constant(), env),
      })
    : null;
  const names = new Map();
  function declare(direction, shape) {
    const raw = id();
    if (definitions.has(raw.text)) fail('signal collides with parameter', raw);
    for (const token of buses ? buses.declare(raw, direction, shape) : [raw]) {
      if (names.has(token.text)) fail('duplicate signal', token);
      names.set(token.text, { token, direction });
    }
  }
  expect('(');
  let direction, shape;
  do {
    if (['input', 'output'].includes(peek().text)) {
      direction = tokens[pos++].text;
      expect('logic');
      shape = buses?.range();
    }
    if (!direction) fail('expected input or output');
    declare(direction, shape);
  } while (accept(','));
  expect(')');
  expect(';');
  const portOrder = [...names.keys()];
  while (accept('logic')) {
    const local = buses?.range();
    do declare('wire', local);
    while (accept(','));
    expect(';');
  }
  const comb = new Map(),
    initial = new Map(),
    next = new Map();
  function assignment(table, op) {
    const raw = id();
    const targets = buses ? buses.reference(raw, table === comb) : [raw];
    expect(op);
    const lanes = buses ? buses.rhs(targets.length) : [scalarRhs(raw)];
    for (const [i, target] of targets.entries()) {
      const signal = names.get(target.text);
      if (!signal || signal.direction === 'input' || table.has(target.text))
        fail('expected a declared, unique writable signal', target);
      table.set(target.text, { target, rhs: lanes[i] });
    }
  }
  function scalarRhs(target) {
    const rhs = [];
    while (!accept(';')) {
      const t = peek();
      if (!t.text) fail('unterminated assignment');
      if (/^[a-zA-Z_]/.test(t.text) && !names.has(t.text)) fail('unknown signal ' + t.text, t);
      rhs.push(t);
      pos++;
    }
    if (!rhs.length) fail('empty assignment', target);
    return rhs;
  }
  function block(table, op) {
    if (!accept('begin')) return assignment(table, op);
    do assignment(table, op);
    while (!accept('end'));
  }
  while (peek().text !== 'always_ff') {
    if (accept('assign')) assignment(comb, '=');
    else if (accept('always_comb')) {
      const statements = new Map();
      block(statements, '=');
      for (const [key, stmt] of statements) {
        if (comb.has(key)) fail('multiple drivers', stmt.target);
        for (const token of stmt.rhs) {
          if (statements.has(token.text) && !comb.has(token.text))
            fail('read before blocking assignment', token);
        }
        comb.set(key, stmt);
      }
    } else fail('expected assign, always_comb or always_ff');
  }
  expect('always_ff');
  expect('@');
  expect('(');
  function control() {
    const token = id();
    if (buses && !buses.scalar(token.text)) fail('expected scalar control', token);
    if (names.get(token.text)?.direction !== 'input') fail('control must be an input', token);
    return token.text;
  }
  function edge() {
    if (!['posedge', 'negedge'].includes(peek().text)) fail('expected edge');
    return tokens[pos++].text;
  }
  const clock = { edge: edge(), name: control() };
  const asyncReset = accept('or') ? { edge: edge(), name: control() } : null;
  expect(')');
  const outer = accept('begin');
  expect('if');
  expect('(');
  const active = accept('!') ? 0 : 1;
  const reset = { name: control(), active, kind: asyncReset ? 'async' : 'sync' };
  if (
    clock.name === reset.name ||
    (asyncReset &&
      (reset.name !== asyncReset.name || active !== Number(asyncReset.edge === 'posedge')))
  )
    fail('inconsistent reset or clock');
  expect(')');
  block(initial, '<=');
  expect('else');
  block(next, '<=');
  if (outer) expect('end');
  expect('endmodule');
  if (peek().text) fail('expected a single module');
  if (initial.size !== next.size) fail('incomplete reset');
  const fresh = freshNames(names);
  const registers = [],
    ports = [],
    wires = [],
    equations = [];
  const synthetic = (text, token = module) => ({ ...token, text });
  const alias = new Map();
  for (const [name, { token, direction: dir }] of names) {
    if ([clock.name, reset.name].includes(name)) continue;
    if (dir !== 'wire') ports.push([dir, token]);
    if (next.has(name)) {
      const init = initial.get(name);
      if (comb.has(name) || init?.rhs.length !== 1 || !/^1'b[01]$/.test(init.rhs[0].text))
        fail('expected a single driver and a constant reset bit', token);
      const q = dir === 'output' ? (buses ? '__reg_' + registers.length : fresh()) : name;
      const d = fresh();
      registers.push({ name: q, next: d, reset: Number(init.rhs[0].text.at(-1)) });
      if (dir === 'output') {
        alias.set(name, q);
        equations.push([token, [synthetic(q, token)]]);
      }
      ports.push(['input', synthetic(q, token)], ['output', synthetic(d, token)]);
    } else if (dir === 'wire') wires.push(token);
  }
  const statePorts = new Map(registers.map((r) => [r.name, r.next]));
  for (const [name, { target, rhs }] of [...comb, ...next]) {
    const dest = next.has(name) ? statePorts.get(alias.get(name) ?? name) : name;
    equations.push([
      synthetic(dest, target),
      rhs.map((t) => {
        if (t.text === clock.name || t.text === reset.name) fail('controls cannot drive data', t);
        return alias.has(t.text) ? synthetic(alias.get(t.text), t) : t;
      }),
    ]);
  }
  const pure = [synthetic('module'), module, synthetic('(')];
  for (const [i, [dir, token]] of ports.entries()) {
    if (i) pure.push(synthetic(','));
    pure.push(synthetic(dir), token);
  }
  pure.push(synthetic(')'), synthetic(';'));
  for (const token of wires) pure.push(synthetic('wire'), token, synthetic(';'));
  for (const [lhs, rhs] of equations)
    pure.push(synthetic('assign', lhs), lhs, synthetic('='), ...rhs, synthetic(';', rhs.at(-1)));
  pure.push(synthetic('endmodule'), peek());
  const { logic, origins } = readScalarTokens(pure);
  const core = validateSequentialIR({
    ir_version: 'sequential-ir/1.0',
    clock,
    reset,
    portOrder,
    registers,
    logic,
  });
  return {
    ir: buses ? buses.finish(core, next) : core,
    origins,
    ...(env.size && { parameters: Object.fromEntries(env) }),
  };
}

export function emitSequential(ir) {
  if (Object.getOwnPropertyDescriptor(ir, 'ir_version')?.value === 'sequential-vector/1.0')
    return emitVector(ir);
  const { inputs } = sequentialInterface(ir);
  const { logic, clock, reset, registers } = ir;
  const ports = [clock.name, reset.name, ...inputs];
  const occupied = new Set([logic.module, ...ports, ...logic.ports.map((p) => p.name)]);
  for (const name of occupied)
    if (!valid(name)) throw Error('Unsupported SystemVerilog name ' + name);
  const fresh = freshNames(occupied);
  const inputNames = new Set(ports);
  const declaration = ir.portOrder.map(
    (name) => (inputNames.has(name) ? 'input' : 'output') + ' logic ' + name,
  );
  const lines = ['module ' + logic.module + '(' + declaration.join(', ') + ');'];
  const ids = new Map(logic.ports.map((p) => [p.name, p.name]));
  const ordered = topologicalNodes(logic);
  for (const n of ordered) ids.set(n.id, fresh());
  const internal = [
    ...registers.flatMap((r) => [r.name, r.next]),
    ...ordered.map((n) => ids.get(n.id)),
  ];
  lines.push('  logic ' + internal.join(', ') + ';');
  for (const n of ordered)
    lines.push(
      '  ' +
        driver(
          'assign',
          n.op,
          ids.get(n.id),
          n.args.map((id) => ids.get(id)),
        ),
    );
  for (const p of logic.ports)
    if (p.direction === 'output')
      lines.push('  assign ' + p.name + ' = ' + ids.get(p.source) + ';');
  const asyncEdge =
    reset.kind === 'async' ? ' or ' + (reset.active ? 'posedge ' : 'negedge ') + reset.name : '';
  lines.push(
    '  always_ff @(' + clock.edge + ' ' + clock.name + asyncEdge + ') begin',
    '    if (' + (reset.active ? '' : '!') + reset.name + ') begin',
  );
  for (const r of registers) lines.push('      ' + r.name + " <= 1'b" + r.reset + ';');
  lines.push('    end else begin');
  for (const r of registers) lines.push('      ' + r.name + ' <= ' + r.next + ';');
  lines.push('    end', '  end', 'endmodule', '');
  return lines.join('\n');
}

function emitVector(ir) {
  const { ports, state, core } = validateSequentialVector(ir);
  const { logic, clock, reset, registers } = core;
  const occupied = new Set([
    logic.module,
    ...logic.ports.map((p) => p.name),
    ...[...ports, ...state].map((b) => b.name),
  ]);
  for (const name of [logic.module, ...ports.map((p) => p.name), ...state.map((s) => s.name)])
    if (!valid(name)) throw Error('Unsupported SystemVerilog name ' + name);
  const fresh = freshNames(occupied);
  function nextName(bus) {
    let name;
    do name = fresh();
    while (bus.left !== null && bus.bits.some((b) => occupied.has(name + '_' + b.index)));
    return name;
  }
  const range = (b) => (b.left === null ? '' : '[' + b.left + ':' + b.right + '] ');
  const declaration = ports.map((bus) => bus.direction + ' logic ' + range(bus) + bus.name);
  const lines = ['module ' + logic.module + '(' + declaration.join(', ') + ');'];
  const ids = new Map(),
    registered = new Set();
  for (const port of ports) for (const bit of port.bits) ids.set(bit.name, bitLabel(port, bit));
  const external = new Set(ports.map((p) => p.name));
  let offset = 0;
  const stateWrites = state.map((bus) => {
    const d = nextName(bus);
    const isOutput = external.has(bus.name);
    if (!isOutput) lines.push('  logic ' + range(bus) + bus.name + ';');
    lines.push('  logic ' + range(bus) + d + ';');
    let resetBits = '';
    for (const bit of bus.bits) {
      const reg = registers[offset++];
      ids.set(reg.name, bitLabel(bus, bit));
      ids.set(reg.next, bitLabel({ name: d }, bit));
      if (isOutput) registered.add(bit.name);
      resetBits += reg.reset;
    }
    return { name: bus.name, next: d, init: bus.width + "'b" + resetBits };
  });
  const ordered = topologicalNodes(logic);
  for (const node of ordered) {
    const name = fresh();
    ids.set(node.id, name);
    lines.push('  logic ' + name + ';');
  }
  for (const node of ordered)
    lines.push(
      '  ' +
        driver(
          'assign',
          node.op,
          ids.get(node.id),
          node.args.map((a) => ids.get(a)),
        ),
    );
  for (const p of logic.ports)
    if (p.direction === 'output' && !registered.has(p.name))
      lines.push('  assign ' + ids.get(p.name) + ' = ' + ids.get(p.source) + ';');
  const asyncEdge =
    reset.kind === 'async' ? ' or ' + (reset.active ? 'posedge ' : 'negedge ') + reset.name : '';
  lines.push(
    '  always_ff @(' + clock.edge + ' ' + clock.name + asyncEdge + ') begin',
    '    if (' + (reset.active ? '' : '!') + reset.name + ') begin',
  );
  for (const r of stateWrites) lines.push('      ' + r.name + ' <= ' + r.init + ';');
  lines.push('    end else begin');
  for (const r of stateWrites) lines.push('      ' + r.name + ' <= ' + r.next + ';');
  lines.push('    end', '  end', 'endmodule', '');
  return lines.join('\n');
}
