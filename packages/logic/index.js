export class LogicIRError extends Error {
  constructor(code, path, message) {
    super(`${path}: ${message}`);
    this.name = 'LogicIRError';
    this.code = code;
    this.path = path;
  }
}

function fail(code, path, message) {
  throw new LogicIRError(code, path, message);
}

// All operands are validated bits. The function signature also defines the gate arity.
const gates = new Map([
  ['zero', () => 0],
  ['one', () => 1],
  ['not', (a) => 1 - a],
  ['and', (a, b) => a & b],
  ['nand', (a, b) => 1 - (a & b)],
  ['or', (a, b) => a | b],
  ['nor', (a, b) => 1 - (a | b)],
  ['xor', (a, b) => a ^ b],
]);

function dataKeys(value, path, array = false) {
  if (!value || typeof value !== 'object' || Array.isArray(value) !== array)
    fail('INVALID_SHAPE', path, array ? 'expected array' : 'expected object');
  const proto = Object.getPrototypeOf(value);
  if (array ? proto !== Array.prototype : proto !== Object.prototype && proto !== null)
    fail('INVALID_SHAPE', path, 'expected plain JSON data');

  const keys = Reflect.ownKeys(value);
  for (const [index, key] of keys.entries()) {
    if (array && key === 'length' && index === value.length) continue;
    const field = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== 'string' || !field.enumerable || !Object.hasOwn(field, 'value'))
      fail('INVALID_SHAPE', path, 'expected own enumerable data properties');
    if (array && key !== String(index))
      fail('INVALID_SHAPE', path, 'expected dense array without extra fields');
  }
  return keys;
}

function record(value, path, fields, optional = []) {
  const keys = dataKeys(value, path);
  for (const key of fields)
    if (!Object.hasOwn(value, key)) fail('INVALID_SHAPE', `${path}.${key}`, 'missing field');
  for (const key of keys)
    if (!fields.includes(key) && !optional.includes(key))
      fail('INVALID_SHAPE', `${path}.${key}`, 'unexpected field');
}

function checkName(name, path) {
  if (typeof name !== 'string' || !name.trim())
    fail('INVALID_NAME', path, 'expected nonblank name');
}

function declarations(ir) {
  record(ir, '$', ['ir_version', 'module', 'ports', 'nodes']);
  if (ir.ir_version !== 'logic-ir/1.0')
    fail('UNSUPPORTED_VERSION', '$.ir_version', 'expected logic-ir/1.0');
  checkName(ir.module, '$.module');
  dataKeys(ir.ports, '$.ports', true);
  dataKeys(ir.nodes, '$.nodes', true);

  const declared = new Map();
  const inputs = new Set();
  const outputs = [];
  const nodes = new Map();
  function declare(id, path) {
    checkName(id, path);
    if (declared.has(id))
      fail('DUPLICATE_ID', path, `${id} already declared at ${declared.get(id)}`);
    declared.set(id, path);
  }

  for (const [i, port] of ir.ports.entries()) {
    const path = `$.ports[${i}]`;
    record(port, path, ['name', 'direction', 'width'], ['source']);
    declare(port.name, path + '.name');
    if (port.width !== 1) fail('UNSUPPORTED_WIDTH', path + '.width', 'expected width 1');
    if (port.direction === 'input') {
      if (Object.hasOwn(port, 'source'))
        fail('INVALID_SOURCE', path + '.source', 'input must not have a source');
      inputs.add(port.name);
    } else if (port.direction === 'output') {
      if (!Object.hasOwn(port, 'source'))
        fail('INVALID_SOURCE', path + '.source', 'output requires a source');
      outputs.push({ port, path });
    } else fail('INVALID_DIRECTION', path + '.direction', 'expected input or output');
  }
  if (!outputs.length) fail('MISSING_OUTPUT', '$.ports', 'expected at least one output');

  for (const [i, node] of ir.nodes.entries()) {
    const path = `$.nodes[${i}]`;
    record(node, path, ['id', 'op', 'args']);
    declare(node.id, path + '.id');
    const gate = gates.get(node.op);
    if (!gate) fail('UNSUPPORTED_OP', path + '.op', `unsupported operation for ${node.id}`);
    dataKeys(node.args, path + '.args', true);
    if (node.args.length !== gate.length)
      fail('INVALID_ARITY', path + '.args', `${node.op} expects ${gate.length} operands`);
    nodes.set(node.id, { node, path });
  }

  function reference(id, path) {
    checkName(id, path);
    if (nodes.has(id) || inputs.has(id)) return;
    if (declared.has(id)) fail('OUTPUT_REFERENCE', path, `output ${id} cannot drive a signal`);
    fail('UNKNOWN_REFERENCE', path, `no driver for ${id}`);
  }
  for (const { port, path } of outputs) reference(port.source, path + '.source');
  for (const { node, path } of nodes.values())
    for (const [i, arg] of node.args.entries()) reference(arg, `${path}.args[${i}]`);
  return { inputs, outputs, nodes };
}

// Visit all nodes, including unused logic. Sorted roots and ordered operands fix the
// traversal independently of the JSON array order. An explicit stack handles deep chains.
function order(nodes) {
  const ordered = [];
  const complete = new Set();
  const active = new Set();
  for (const root of [...nodes.keys()].sort()) {
    if (complete.has(root)) continue;
    const stack = [{ id: root, next: 0 }];
    active.add(root);
    while (stack.length) {
      const frame = stack.at(-1);
      const { node, path } = nodes.get(frame.id);
      if (frame.next === node.args.length) {
        stack.pop();
        active.delete(node.id);
        complete.add(node.id);
        ordered.push(node);
        continue;
      }
      const i = frame.next++;
      const id = node.args[i];
      if (!nodes.has(id) || complete.has(id)) continue;
      if (active.has(id)) {
        const cycle = stack.slice(stack.findIndex((f) => f.id === id)).map((f) => f.id);
        fail('COMBINATIONAL_CYCLE', `${path}.args[${i}]`, [...cycle, id].join(' -> '));
      }
      active.add(id);
      stack.push({ id, next: 0 });
    }
  }
  return ordered;
}

export function topologicalNodes(ir) {
  return order(declarations(ir).nodes);
}

export function validateLogicIR(ir) {
  topologicalNodes(ir);
  return ir;
}

export function evaluateLogic(ir, inputs) {
  const graph = declarations(ir);
  const nodes = order(graph.nodes);
  const values = new Map();
  for (const key of dataKeys(inputs, 'inputs')) {
    const path = `inputs[${JSON.stringify(key)}]`;
    if (!graph.inputs.has(key)) fail('UNKNOWN_INPUT', path, 'undeclared input');
    const bit = inputs[key];
    if (!Object.is(bit, 0) && bit !== 1) fail('INVALID_BIT', path, 'expected 0 or 1');
    values.set(key, bit);
  }
  for (const key of graph.inputs)
    if (!values.has(key)) fail('MISSING_INPUT', `inputs[${JSON.stringify(key)}]`, 'missing input');

  for (const { id, op, args } of nodes)
    values.set(id, gates.get(op)(...args.map((ref) => values.get(ref))));
  return Object.fromEntries(graph.outputs.map(({ port }) => [port.name, values.get(port.source)]));
}
