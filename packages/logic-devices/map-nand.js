import { devices, pins } from '../editor/model.js';
import { topologicalNodes } from '../logic/index.js';
import { checkPackage } from './index.js';

const template = devices.find(([, , chip]) => chip.value === 'SN74HC00N')[2];

// Only eliminate AND if every observation of that signal is the same NOT.
// An output port counts as an observation, including on otherwise dead logic.
function lower(logic) {
  const ordered = topologicalNodes(logic);
  const byId = new Map(ordered.map((node) => [node.id, node]));
  const uses = new Map();
  function use(id, sink) {
    if (!uses.has(id)) uses.set(id, []);
    uses.get(id).push(sink);
  }
  for (const node of ordered) for (const id of node.args) use(id, node);
  const outputs = new Map();
  const inputs = [];
  for (const p of logic.ports) {
    if (
      !/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(p.name) ||
      ['GND', 'VCC', '__proto__', 'prototype', 'constructor'].includes(p.name)
    )
      throw new Error(`unsupported port name ${p.name}`);
    if (p.direction === 'input') {
      if (!uses.has(p.name)) throw new Error(`unused input ${p.name}`);
      inputs.push(p.name);
    } else {
      if (!byId.has(p.source) || outputs.has(p.source))
        throw new Error(`unsupported output alias ${p.name}`);
      use(p.source, p);
      outputs.set(p.source, p.name);
    }
  }
  const gates = [];
  for (const node of ordered) {
    const { id, op, args } = node;
    if (op === 'zero' && uses.has(id)) continue;
    if (op === 'not' && byId.get(args[0])?.op === 'and') continue;
    let result = id;
    if (op === 'and') {
      const sinks = uses.get(id) ?? [];
      if (sinks.length !== 1 || sinks[0].op !== 'not')
        throw new Error(`${id}: AND must drive only one NOT`);
      result = sinks[0].id;
    } else if (op !== 'nand') throw new Error(`${id}: unsupported operation ${op}`);
    const idle = !uses.has(result);
    // Handle the explicit idle units retained by extractLogic. Do not discard
    // unrelated dead logic or silently reinterpret a live constant input.
    const grounded = args.filter((id) => byId.get(id)?.op === 'zero').length;
    if (grounded !== (idle ? 2 : 0))
      throw new Error(`${result}: expected live NAND or grounded spare`);
    gates.push({ result, args, idle, sources: result === id ? [id] : [id, result] });
  }
  for (const id of outputs.keys())
    if (byId.get(id).op === 'zero') throw new Error(`${id}: unsupported constant output`);
  return { gates, inputs: inputs.sort(), outputs };
}

/** Map a scalar NAND network to new PDIP-14 packages, with no external execution. */
export function mapNand(logic) {
  const { gates, inputs, outputs } = lower(logic);
  const contract = {
    module: logic.module,
    inputs,
    outputs: [...outputs.values()].sort(),
    ground: 'GND',
    power: 'VCC',
    unused: [],
  };
  const reserved = new Set([...inputs, ...contract.outputs, contract.ground, contract.power]);
  const counters = { N: 0, NC: 0 };
  function fresh(prefix) {
    let name;
    do name = prefix + ++counters[prefix];
    while (reserved.has(name));
    return name;
  }
  const signals = new Map(inputs.map((name) => [name, name]));
  const components = [],
    units = {};
  let next = 0;
  while (next < gates.length) {
    const chip = structuredClone(template);
    chip.id = 'U' + (components.length + 1);
    chip.power_unit_connections = { 7: contract.ground, 14: contract.power };
    components.push(chip);
    for (const [unit, { A, B, Y }] of Object.entries(chip.package_units)) {
      const id = chip.id + '.' + unit;
      const gate = gates[next++];
      units[id] = gate?.sources ?? [];
      if (!gate || gate.idle) {
        contract.unused.push(id);
        chip.terminals[A] = chip.terminals[B] = contract.ground;
        chip.terminals[Y] = fresh('NC');
      } else {
        chip.terminals[A] = signals.get(gate.args[0]);
        chip.terminals[B] = signals.get(gate.args[1]);
        chip.terminals[Y] = outputs.get(gate.result) ?? fresh('N');
        signals.set(gate.result, chip.terminals[Y]);
      }
    }
  }

  const groups = new Map();
  for (const chip of components) {
    for (const { net, name } of pins(chip)) {
      if (!groups.has(net)) groups.set(net, []);
      groups.get(net).push(chip.id + '.' + name);
    }
  }
  const wires = [...groups].map(([net, refs], i) => ({
    id: 'w' + (i + 1),
    pins: refs,
    net_labels: [net],
  }));
  const nets = Object.fromEntries(
    [...groups.keys()].map((name) => [name, { origin: 'generated' }]),
  );
  nets.GND.spice_ground = true;
  const ir = {
    ir_version: 'schematic-ir/1.0',
    document_id: logic.module,
    read_status: 'born-digital',
    source: { kind: 'generated', logic_units: units },
    interpretation: { detected_families: ['unknown'], crossing_convention: 'unknown' },
    components,
    nets,
    observations: { wires, crossings: [] },
    uncertainties: [],
    render_request: { preset: 'default', backend: 'auto', crossing_compatibility: 'standard' },
  };
  checkPackage(ir, contract);
  return { ir, contract };
}
