import { assertSafeData } from '../core/data.js';
import { topologicalNodes } from '../logic/index.js';

// Deliberately closed subset of write_json. A vector that happened to be
// truncated to one connected bit is still outside the scalar interface.
const operators = new Map([
  ['$not', 'not'],
  ['$and', 'and'],
  ['$or', 'or'],
  ['$xor', 'xor'],
  ['$_NOT_', 'not'],
  ['$_AND_', 'and'],
  ['$_NAND_', 'nand'],
  ['$_OR_', 'or'],
  ['$_NOR_', 'nor'],
  ['$_XOR_', 'xor'],
]);

function keys(obj, path, allowed) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj))
    throw new Error(`${path}: expected record`);
  const names = Object.keys(obj);
  for (const key of names)
    if (!key.trim() || (allowed && !allowed.includes(key)))
      throw new Error(`${path}: unexpected field ${key}`);
  return names.sort();
}

function attributes(obj, path, isModule = false) {
  keys(obj, path + '.attributes', isModule ? ['src', 'top'] : ['src']);
  if (Object.hasOwn(obj, 'src') && typeof obj.src !== 'string')
    throw new Error(`${path}: invalid source location`);
  if (isModule && !(typeof obj.top === 'string' && /^0*1$/.test(obj.top)))
    throw new Error(`${path}: expected explicit top module`);
  return obj.src ?? null;
}

function sourceLocation(record, path) {
  if (record.hide_name !== 0 && record.hide_name !== 1)
    throw new Error(`${path}: invalid hide_name`);
  return attributes(record.attributes, path);
}

// Signal IDs are numbers. Constants are strings. Never coerce one into the other.
function scalar(bits, path, allowConstant = true) {
  if (!Array.isArray(bits) || bits.length !== 1) throw new Error(`${path}: expected a single bit`);
  const [bit] = bits;
  if (Number.isSafeInteger(bit) && bit >= 2) return bit;
  if (allowConstant && (bit === '0' || bit === '1')) return bit;
  throw new Error(`${path}: invalid bit or unsupported constant`);
}

function decodeCell(name, cell) {
  const path = 'cell ' + name;
  keys(cell, path, [
    'hide_name',
    'type',
    'parameters',
    'attributes',
    'port_directions',
    'connections',
  ]);
  const op = operators.get(cell.type);
  if (!op) throw new Error(`${path}: unsupported cell type ${cell.type}`);
  const src = sourceLocation(cell, path);
  const inputs = op === 'not' ? ['A'] : ['A', 'B'];
  const pins = [...inputs, 'Y'];
  keys(cell.connections, path + '.connections', pins);
  keys(cell.port_directions, path + '.port_directions', pins);
  for (const pin of pins)
    if (cell.port_directions[pin] !== (pin === 'Y' ? 'output' : 'input'))
      throw new Error(`${path}.${pin}: invalid pin direction`);

  const params = cell.type.startsWith('$_')
    ? []
    : [...pins.map((p) => p + '_WIDTH'), ...inputs.map((p) => p + '_SIGNED')];
  keys(cell.parameters, path + '.parameters', params);
  for (const param of params) {
    const value = cell.parameters[param];
    const expected = param.endsWith('_WIDTH') ? /^0*1$/ : /^0+$/;
    if (typeof value !== 'string' || !expected.test(value))
      throw new Error(`${path}: expected unsigned scalar parameter ${param}`);
  }
  const args = inputs.map((p) => scalar(cell.connections[p], path + '.' + p));
  const bit = scalar(cell.connections.Y, path + '.Y', false);
  return { op, args, bit, src };
}

/** Read a parsed single-module Yosys 0.72 write_json result. No tool execution. */
export function readYosys(json) {
  assertSafeData(json);
  keys(json, 'design', ['creator', 'modules']);
  if (typeof json.creator !== 'string' || !/^Yosys 0\.72(?: |$)/.test(json.creator))
    throw new Error('expected Yosys 0.72 write_json');
  const modules = keys(json.modules, 'modules');
  if (modules.length !== 1) throw new Error('expected exactly one module');
  const [module] = modules;
  const top = json.modules[module];
  keys(top, module, ['attributes', 'ports', 'cells', 'netnames']);
  attributes(top.attributes, module, true);

  const drivers = new Map();
  const origins = new Map();
  const portNames = keys(top.ports, 'ports');
  const reserved = new Set(portNames);
  const nodes = [];
  function claim(bit, origin, port) {
    if (drivers.has(bit)) throw new Error(`bit ${bit}: multiple drivers`);
    let id = port ?? (typeof bit === 'string' ? 'const' + bit : 'n' + bit);
    if (!port) while (reserved.has(id)) id = '_' + id;
    reserved.add(id);
    drivers.set(bit, id);
    origins.set(id, { bit, ...origin, nets: [] });
    return id;
  }
  function reference(bit, path) {
    if (typeof bit === 'string' && !drivers.has(bit)) {
      const id = claim(bit, { constant: bit });
      nodes.push({ id, op: bit === '0' ? 'zero' : 'one', args: [] });
    }
    if (!drivers.has(bit)) throw new Error(`${path}: undriven bit ${bit}`);
    return drivers.get(bit);
  }

  const ports = portNames.map((name) => {
    const port = top.ports[name];
    keys(port, 'port ' + name, ['direction', 'bits']);
    const { direction } = port;
    if (direction === 'input') claim(scalar(port.bits, name, false), { port: name }, name);
    else if (direction !== 'output') throw new Error(`${name}: unsupported port direction`);
    return { name, direction, width: 1 };
  });

  // Register all drivers before resolving references, including unused cells.
  const pending = keys(top.cells, 'cells').map((cell) => {
    const { op, args, bit, src } = decodeCell(cell, top.cells[cell]);
    const id = claim(bit, { cell, type: top.cells[cell].type, src, inputBits: args });
    return { id, op, args, cell };
  });
  for (const { id, op, args, cell } of pending)
    nodes.push({ id, op, args: args.map((bit) => reference(bit, cell)) });
  for (const port of ports) {
    if (port.direction !== 'output') continue;
    const bit = scalar(top.ports[port.name].bits, port.name);
    port.source = reference(bit, port.name);
    origins.set(port.name, { bit, port: port.name, driver: port.source });
  }
  for (const name of keys(top.netnames, 'netnames')) {
    const net = top.netnames[name];
    const path = 'net ' + name;
    keys(net, path, ['hide_name', 'bits', 'attributes']);
    const bit = scalar(net.bits, path);
    const src = sourceLocation(net, path);
    if (Object.hasOwn(top.ports, name) && origins.get(name).bit !== bit)
      throw new Error(`${path}: inconsistent port bit`);
    origins.get(reference(bit, path)).nets.push({ name, src });
  }

  const logic = { ir_version: 'logic-ir/1.0', module, ports, nodes };
  logic.nodes = topologicalNodes(logic);
  return { logic, origins: Object.fromEntries(origins) };
}
