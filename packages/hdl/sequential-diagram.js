import { isDeepStrictEqual } from 'node:util';
import { analyzeIR } from '../core/topology.js';
import { logicWires } from '../editor/model.js';
import { topologicalNodes } from '../logic/index.js';
import { conceptualGate } from '../logic-devices/index.js';
import { checkRegisters, mapRegisters } from '../logic-devices/registers.js';
import {
  newPackage,
  packageGates,
  registerPins,
  registerTemplate,
} from '../logic-devices/sn74hc.js';

const rails = { ground: 'GND', power: 'VCC' };
const spare = (id, pin) => '$nc_' + id + '_' + pin;

// The reference supplies the state cut, port order and wire identities.
// A direct output gives its driving net a readable name. Multiple observers
// of the same Q, input, gate or supply still share just one physical wire.
function interfaceFor(ir) {
  const bank = mapRegisters(ir);
  const core = ir.ir_version === 'sequential-vector/1.0' ? ir.core : ir;
  const { logic, registers, portOrder } = core;
  const state = new Set(registers.map((r) => r.name));
  const ports = new Map(logic.ports.map((p) => [p.name, p]));
  const names = new Map();
  for (const p of logic.ports)
    if (p.direction === 'input' && !state.has(p.name)) names.set(p.name, p.name);
  for (const { id, op } of logic.nodes)
    if (op === 'zero' || op === 'one') names.set(id, op === 'one' ? rails.power : rails.ground);
  for (const name of portOrder) {
    const source = ports.get(name)?.source;
    if (source !== undefined && !names.has(source)) names.set(source, name);
  }
  // Long instance paths make labels collide with adjacent pins. Keep full
  // names in the register map, but give internal wires short local labels.
  const reserved = new Set(portOrder);
  const counters = { Q: 0, D: 0, N: 0, NC: 0 };
  function assign(id, prefix) {
    if (names.has(id)) return;
    let name;
    do name = prefix + ++counters[prefix];
    while (reserved.has(name));
    names.set(id, name);
  }
  for (const r of registers) assign(r.name, 'Q');
  for (const r of registers) assign(ports.get(r.next).source, 'D');
  const nodes = topologicalNodes(logic);
  for (const n of nodes) assign(n.id, 'N');
  for (const c of bank.components)
    for (const name of Object.values(c.terminals)) if (name.startsWith('$nc_')) assign(name, 'NC');
  const net = (id) => names.get(id) ?? id;
  const external = portOrder.map((name) => ({
    name,
    direction: ports.get(name)?.direction ?? 'input',
    net: net(ports.get(name)?.source ?? name),
  }));
  return { bank, core, net, external, nodes };
}

// Lean checks the proposed labels against the actual drivers and pin tables.
export function sequentialWireHints(ir) {
  const { core, net, nodes } = interfaceFor(ir);
  const inputs = core.logic.ports.filter((p) => p.direction === 'input').map((p) => p.name);
  return [...inputs, ...nodes.map((n) => n.id)].map((id) => [id, net(id)]);
}

function addGates(components, nodes, net, mode) {
  const free = new Map();
  for (const { id, op, args } of nodes) {
    if (!args.length) continue;
    const [a, b] = args.map(net);
    if (mode === 'gates') {
      components.push({
        id: 'G' + (components.length + 1),
        device_class: 'logic_gate',
        type: 'logic_basic.' + op,
        terminals: { A: a, ...(b === undefined ? {} : { B: b }), Y: net(id) },
      });
      continue;
    }
    if (!free.get(op)?.length) {
      const chip = newPackage('U' + (components.length + 1), op, rails);
      components.push(chip);
      const slots = Object.values(chip.package_units);
      for (const { A, B, Y } of slots) {
        chip.terminals[A] = rails.ground;
        if (B) chip.terminals[B] = rails.ground;
        chip.terminals[Y] = spare(chip.id, Y);
      }
      free.set(
        op,
        slots.map((slot) => ({ chip, ...slot })),
      );
    }
    const { chip, A, B, Y } = free.get(op).shift();
    chip.terminals[A] = a;
    if (B) chip.terminals[B] = b;
    chip.terminals[Y] = net(id);
  }
}

/** Place real register packages and either conceptual gates or PDIP-14 logic. */
export function mapSequentialDiagram(ir, { mode = 'gates' } = {}) {
  if (mode !== 'gates' && mode !== 'packages') throw Error('expected gates or packages');
  const { bank, core, net, external, nodes } = interfaceFor(ir);
  const components = bank.components.map(({ id, terminals }) => {
    const part = { ...registerTemplate(), id };
    for (const table of [part.terminals, part.power_unit_connections])
      for (const pin of Object.keys(table)) table[pin] = net(terminals[pin]);
    return part;
  });
  addGates(components, nodes, net, mode);
  if (components.length > 100) throw Error('图稿超过 100 个器件的绘图上限');
  const wires = logicWires(components);
  const names = new Set([...wires.map((w) => w.net_labels[0]), ...external.map((p) => p.net)]);
  const nets = Object.fromEntries([...names].map((name) => [name, { origin: 'generated' }]));
  nets.GND.spice_ground = true;
  const schematic = {
    ir_version: 'schematic-ir/1.0',
    document_id: core.logic.module,
    read_status: 'born-digital',
    source: { kind: 'generated', logic_units: {}, sequential_ports: external },
    interpretation: { detected_families: ['unknown'], crossing_convention: 'unknown' },
    components,
    nets,
    observations: { wires, crossings: [] },
    uncertainties: [],
    render_request: { preset: 'default', backend: 'auto', crossing_compatibility: 'standard' },
  };
  checkSequentialDiagram(ir, schematic);
  return schematic;
}

function readPins(schematic, core, external) {
  const report = analyzeIR(schematic);
  if (!report.valid) throw Error('IR errors: ' + report.errors.join('; '));
  if (
    schematic.source.kind !== 'generated' ||
    schematic.read_status !== 'born-digital' ||
    Object.hasOwn(schematic.provenance ?? {}, 'reader') ||
    schematic.uncertainties?.length ||
    schematic.observations.crossings.length ||
    schematic.components.some((c) => c.pins_unobserved?.length) ||
    !report.topology.safe_for_full_netlist
  )
    throw Error('expected a generated sequential drawing');
  if (
    schematic.document_id !== core.logic.module ||
    !isDeepStrictEqual(external, schematic.source.sequential_ports) ||
    external.some(
      (p) =>
        !Object.hasOwn(schematic.nets, p.net) ||
        (p.name !== p.net && Object.hasOwn(schematic.nets, p.name)),
    )
  )
    throw Error('inconsistent sequential interface');
  if (schematic.components.length > 100) throw Error('图稿超过 100 个器件的绘图上限');
  const registers = new Map(),
    gates = new Map(),
    unused = [];
  for (const chip of schematic.components) {
    if (chip.value === 'SN74HC74N') {
      registers.set(chip.id, registerPins(chip));
      continue;
    }
    const units =
      chip.device_class === 'logic_gate' ? [conceptualGate(chip)] : packageGates(chip, rails);
    let live = false;
    for (const gate of units) {
      const { net, pins, inputNets } = gate.origin;
      if (net === spare(chip.id, pins.Y)) {
        if (inputNets.some((n) => n !== rails.ground))
          throw Error(gate.id + ': unused gate input must be grounded');
        unused.push(gate.id);
        continue;
      }
      if (gates.has(net)) throw Error(chip.id + '.' + pins.Y + ': multiple drivers of ' + net);
      gates.set(net, gate);
      live = true;
    }
    if (!live) throw Error(chip.id + ': unexpected spare device');
  }
  return { registers, gates, unused };
}

// Decode the actual circuit with the original cut. Legal changes of gate inputs
// and D connections can be simulated separately from the strict wiring check.
function decode(ir, schematic, strict) {
  const { bank, core, net, external } = interfaceFor(ir);
  const { registers, gates, unused } = readPins(schematic, core, external);
  const readback = structuredClone(ir);
  const result = ir.ir_version === 'sequential-vector/1.0' ? readback.core : readback;
  const sources = new Map();
  for (const p of core.logic.ports) if (p.direction === 'input') sources.set(net(p.name), p.name);
  for (const n of core.logic.nodes) sources.set(net(n.id), n.id);
  function source(actual, expected, location) {
    if (actual === net(expected)) return expected;
    if (strict) throw Error(location + ': expected ' + net(expected) + ', got ' + actual);
    if (!sources.has(actual)) throw Error(location + ': unknown data source ' + actual);
    return sources.get(actual);
  }
  for (const node of result.logic.nodes) {
    if (!node.args.length) continue;
    const wire = net(node.id);
    const gate = gates.get(wire);
    if (!gate) throw Error('missing driver for ' + wire);
    gates.delete(wire);
    const { component, pins, inputNets } = gate.origin;
    if (gate.op !== node.op) throw Error(component + '.' + pins.Y + ': expected ' + node.op);
    node.args = inputNets.map((actual, i) =>
      source(actual, node.args[i], component + '.' + gate.inputs[i]),
    );
  }
  if (gates.size) throw Error('unexpected gate output ' + gates.keys().next().value);
  const ports = new Map(result.logic.ports.map((p) => [p.name, p]));
  const units = Object.values(registerTemplate().package_units);
  for (const [i, part] of bank.components.entries()) {
    const actual = registers.get(part.id);
    if (!actual) throw Error('missing register package ' + part.id);
    registers.delete(part.id);
    for (const [pin, name] of Object.entries(part.terminals)) {
      if (!name.startsWith('$nc_')) continue;
      if (actual[pin] !== net(name)) throw Error(part.id + '.' + pin + ': expected ' + net(name));
      actual[pin] = name;
    }
    for (const [j, { D, Q }] of units.entries()) {
      const reg = core.registers[2 * i + j];
      if (!reg) continue;
      const input = ports.get(reg.next);
      input.source = source(actual[D], input.source, part.id + '.' + D);
      actual[D] = input.source;
      if (actual[Q] !== net(reg.name))
        throw Error(part.id + '.' + Q + ': expected ' + net(reg.name));
      actual[Q] = reg.name;
    }
    part.terminals = actual;
  }
  if (registers.size) throw Error('unexpected register package ' + registers.keys().next().value);
  const checked = checkRegisters(readback, bank);
  const bits = checked.bits.map((bit) => ({ ...bit, qNet: net(bit.q), dNet: net(bit.driver) }));
  return { readback, bank, bits, unused: [...checked.unused, ...unused] };
}

export function readSequentialDiagram(ir, schematic) {
  return decode(ir, schematic, false);
}

export function checkSequentialDiagram(ir, schematic) {
  return decode(ir, schematic, true);
}
