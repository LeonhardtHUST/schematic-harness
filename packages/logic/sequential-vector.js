import { dataKeys, fail, record } from './data.js';
import { packedBits } from './packed-bits.js';
import { sequentialInterface, runTrace } from './sequential.js';

const endpoint = (x) => Number.isInteger(x) && x >= 0 && x <= 65535 && !Object.is(x, -0);
const bad = (path, message) => fail('INVALID_BUS', path, message);

function checkBus(bus, path) {
  record(bus, path, ['name', 'direction', 'left', 'right', 'width', 'bits']);
  const { name, left, right, width, bits } = bus;
  const scalar = left === null && right === null;
  if (
    typeof name !== 'string' ||
    !/^[a-zA-Z_][a-zA-Z_0-9]{0,127}$/.test(name) ||
    name.startsWith('__reg_')
  )
    bad(path, 'invalid or reserved signal name');
  if (
    (!scalar && (!endpoint(left) || !endpoint(right))) ||
    width !== (scalar ? 1 : Math.abs(left - right) + 1) ||
    width > 256
  )
    bad(path, 'invalid packed range');
  dataKeys(bits, path + '.bits', true);
  if (bits.length !== width) bad(path, 'incomplete bit map');
  for (const [i, expected] of packedBits(name, left, right).entries()) {
    const bit = bits[i];
    record(bit, path + '.bits[' + i + ']', ['name', 'index']);
    if (bit.name !== expected.name || !Object.is(bit.index, expected.index))
      bad(path, 'wrong physical index or scalar bit name');
  }
}

// The order of every state bit binds its bus position to the corresponding
// Q/D pair in the scalar machine. Output registers have a private Q alias.
export function validateSequentialVector(ir) {
  record(ir, '$', ['ir_version', 'core', 'ports', 'state']);
  if (ir.ir_version !== 'sequential-vector/1.0')
    fail('UNSUPPORTED_VERSION', '$.ir_version', 'expected sequential-vector/1.0');
  const { core, ports, state } = ir;
  const { inputs, outputs } = sequentialInterface(core);
  dataKeys(ports, '$.ports', true);
  dataKeys(state, '$.state', true);
  const data = new Set(inputs);
  const controls = new Set([core.clock.name, core.reset.name]);
  const directions = new Map();
  let pos = 0;
  const names = new Set();
  for (const [i, port] of ports.entries()) {
    const path = '$.ports[' + i + ']';
    checkBus(port, path);
    if (names.has(port.name) || !['input', 'output'].includes(port.direction))
      bad(path, 'invalid or duplicate port');
    names.add(port.name);
    directions.set(port.name, port);
    for (const { name } of port.bits) {
      const control = controls.has(name);
      if (
        core.portOrder[pos++] !== name ||
        (control && port.left !== null) ||
        port.direction !== (control || data.has(name) ? 'input' : 'output')
      )
        bad(path, 'port order, direction or control mismatch');
    }
  }
  if (pos !== core.portOrder.length) bad('$.ports', 'missing ports');
  const sources = new Map(core.logic.ports.map((p) => [p.name, p.source]));
  const observed = new Set(outputs);
  pos = 0;
  let previous = -1;
  let internal = false;
  for (const [i, bus] of state.entries()) {
    const path = '$.state[' + i + ']';
    checkBus(bus, path);
    const port = directions.get(bus.name);
    if (port) {
      const idx = ports.indexOf(port);
      if (
        internal ||
        idx <= previous ||
        port.direction !== 'output' ||
        port.left !== bus.left ||
        port.right !== bus.right
      )
        bad(path, 'output register range or order mismatch');
      previous = idx;
    } else {
      internal = true;
      if (names.has(bus.name)) bad(path, 'duplicate register');
      names.add(bus.name);
    }
    if (bus.direction !== 'state') bad(path, 'expected state direction');
    for (const { name } of bus.bits) {
      const q = port ? '__reg_' + pos : name;
      if (
        core.registers[pos++]?.name !== q ||
        (port && (!observed.has(name) || sources.get(name) !== q))
      )
        bad(path, 'state bit is not bound to the expected register');
    }
  }
  if (pos !== core.registers.length) bad('$.state', 'missing register');
  if (core.portOrder.length + pos > 4096) bad('$', 'too many interface or state bits');
  return ir;
}

export const bitLabel = (bus, bit) =>
  bit.index === null ? bus.name : bus.name + '[' + bit.index + ']';

// Scalar pins use integers, packed buses use binary strings in declaration
// order, even for a one-bit packed range.
function flatten(values, buses, path, aliases) {
  record(
    values,
    path,
    buses.map((b) => b.name),
  );
  const pairs = [];
  for (const bus of buses) {
    const value = values[bus.name];
    if (bus.left === null) {
      if (!Object.is(value, 0) && value !== 1) fail('INVALID_BIT', path, 'expected a scalar bit');
      pairs.push([bus.name, value]);
    } else {
      if (typeof value !== 'string' || value.length !== bus.width || /[^01]/.test(value))
        fail(
          'INVALID_BIT',
          path,
          'expected exactly ' + bus.width + ' binary digits for ' + bus.name,
        );
      for (const [i, bit] of bus.bits.entries()) pairs.push([bit.name, Number(value[i])]);
    }
  }
  return Object.fromEntries(pairs.map(([key, v], i) => [aliases ? aliases[i].name : key, v]));
}

function pack(values, buses, aliases) {
  let offset = 0;
  return Object.fromEntries(
    buses.map((bus) => {
      const bits = bus.bits.map((bit) => values[aliases ? aliases[offset++].name : bit.name]);
      return [bus.name, bus.left === null ? bits[0] : bits.join('')];
    }),
  );
}

export function runVectorTrace(ir, trace) {
  const { core, ports, state } = validateSequentialVector(ir);
  record(trace, 'trace', ['initial', 'events']);
  const initial = flatten(trace.initial, state, 'trace.initial', core.registers);
  const inputs = ports.filter((p) => p.direction === 'input' && p.name !== core.clock.name);
  const outputs = ports.filter((p) => p.direction === 'output');
  dataKeys(trace.events, 'trace.events', true);
  // Avoid allocating the expanded event table when the core budget would
  // reject it, including long traces on designs with many input-only pins.
  if (trace.events.length * (core.logic.ports.length + core.logic.nodes.length) > 1_000_000)
    fail('TRACE_LIMIT', 'trace.events', 'trace exceeds evaluation budget');
  const events = trace.events.map((row, i) => {
    const path = 'trace.events[' + i + ']';
    record(row, path, ['event', 'inputs']);
    return { event: row.event, inputs: flatten(row.inputs, inputs, path + '.inputs') };
  });
  return runTrace(core, { initial, events }).map((row) => ({
    state: pack(row.state, state, core.registers),
    outputs: pack(row.outputs, outputs),
  }));
}
