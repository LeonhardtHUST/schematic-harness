import { dataKeys, fail, record } from './data.js';
import { evaluateLogic, validateLogicIR } from './index.js';

function bit(value, path) {
  if (!Object.is(value, 0) && value !== 1) fail('INVALID_BIT', path, 'expected 0 or 1');
}

// State is cut at register boundaries. Q and D are ordinary ports on a
// combinational graph, never edges between nodes in that graph.
export function sequentialInterface(ir) {
  record(ir, '$', ['ir_version', 'clock', 'reset', 'portOrder', 'registers', 'logic']);
  if (ir.ir_version !== 'sequential-ir/1.0')
    fail('UNSUPPORTED_VERSION', '$.ir_version', 'expected sequential-ir/1.0');
  validateLogicIR(ir.logic);
  record(ir.clock, '$.clock', ['name', 'edge']);
  record(ir.reset, '$.reset', ['name', 'active', 'kind']);
  if (!['posedge', 'negedge'].includes(ir.clock.edge))
    fail('INVALID_CLOCK', '$.clock.edge', 'unknown edge');
  if (!['sync', 'async'].includes(ir.reset.kind))
    fail('INVALID_RESET', '$.reset.kind', 'expected sync or async');
  bit(ir.reset.active, '$.reset.active');
  const names = new Set([...ir.logic.ports.map((p) => p.name), ...ir.logic.nodes.map((n) => n.id)]);
  for (const key of ['clock', 'reset']) {
    const { name } = ir[key];
    if (typeof name !== 'string' || !name.trim() || names.has(name))
      fail('INVALID_CONTROL', '$.' + key + '.name', 'expected a distinct control name');
    names.add(name);
  }
  dataKeys(ir.registers, '$.registers', true);
  if (!ir.registers.length) fail('MISSING_STATE', '$.registers', 'expected registers');
  const inputs = new Set(),
    outputs = new Set();
  for (const port of ir.logic.ports) (port.direction === 'input' ? inputs : outputs).add(port.name);
  for (const [i, r] of ir.registers.entries()) {
    const path = '$.registers[' + i + ']';
    record(r, path, ['name', 'next', 'reset']);
    if (!inputs.delete(r.name))
      fail('INVALID_STATE', path + '.name', 'expected unique state input');
    if (!outputs.delete(r.next))
      fail('INVALID_NEXT', path + '.next', 'expected unique next-state output');
    bit(r.reset, path + '.reset');
  }
  if (!outputs.size) fail('MISSING_OUTPUT', '$.logic.ports', 'expected an observable output');
  dataKeys(ir.portOrder, '$.portOrder', true);
  const remaining = new Set([...inputs, ...outputs, ir.clock.name, ir.reset.name]);
  if (
    ir.portOrder.length !== remaining.size ||
    ir.portOrder.some((name) => !remaining.delete(name))
  )
    fail('INVALID_PORT_ORDER', '$.portOrder', 'expected each external signal exactly once');
  return { inputs: [...inputs], outputs: [...outputs], state: ir.registers.map((r) => r.name) };
}

export function validateSequentialIR(ir) {
  sequentialInterface(ir);
  return ir;
}

function checkBits(values, keys, path) {
  record(values, path, keys);
  for (const key of keys) bit(values[key], path + '.' + key);
}

// Edge samples are assumed stable through the post-update observation.
// An asynchronous assertion may occur between edges, independently of clock.
export function runTrace(ir, trace) {
  const { inputs, outputs, state } = sequentialInterface(ir);
  record(trace, 'trace', ['initial', 'events']);
  checkBits(trace.initial, state, 'trace.initial');
  dataKeys(trace.events, 'trace.events', true);
  const { logic, registers, reset } = ir;
  // Limit both work (two combinational evaluations per event) and the
  // expansion of a short stimulus into a long list of named observations.
  const slots = trace.events.length * (logic.ports.length + logic.nodes.length);
  const rowSize = [...state, ...outputs].reduce(
    (n, key) => n + JSON.stringify(key).length + 16,
    96,
  );
  if (slots > 1_000_000 || rowSize * trace.events.length > 8 * 1024 * 1024)
    fail('TRACE_LIMIT', 'trace.events', 'trace exceeds evaluation or observation budget');
  let current = { ...trace.initial };
  return trace.events.map((sample, i) => {
    const path = 'trace.events[' + i + ']';
    record(sample, path, ['event', 'inputs']);
    checkBits(sample.inputs, [...inputs, reset.name], path + '.inputs');
    const { [reset.name]: level, ...data } = sample.inputs;
    const active = level === reset.active;
    if (sample.event !== 'edge' && !(sample.event === 'assert' && reset.kind === 'async' && active))
      fail('INVALID_EVENT', path + '.event', 'expected clock edge or active asynchronous reset');
    const wires = active ? null : evaluateLogic(logic, { ...data, ...current });
    // Compute all D values from the old state before changing any Q.
    current = Object.fromEntries(registers.map((r) => [r.name, active ? r.reset : wires[r.next]]));
    const after = evaluateLogic(logic, { ...data, ...current });
    return { state: current, outputs: Object.fromEntries(outputs.map((key) => [key, after[key]])) };
  });
}
