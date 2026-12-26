import { logicWires } from '../editor/model.js';
import { topologicalNodes } from '../logic/index.js';
import { checkPackage } from './index.js';
import { newPackage } from './sn74hc.js';

// Only eliminate AND if every observation of that signal is the same NOT.
// An output port counts as an observation, including on otherwise dead logic.
function lower(logic, nandOnly) {
  const ordered = topologicalNodes(logic);
  const byId = new Map(ordered.map((node) => [node.id, node]));
  const uses = new Map();
  function use(id, sink) {
    if (!uses.has(id)) uses.set(id, []);
    uses.get(id).push(sink);
  }
  for (const node of ordered) for (const id of node.args) use(id, node);
  const outputs = new Map();
  const aliases = new Map();
  const inputs = [];
  // Choose a stable physical name, even if the input IR lists ports in reverse.
  const ports = [...logic.ports].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const p of ports) {
    if (
      !/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(p.name) ||
      ['GND', 'VCC', '__proto__', 'prototype', 'constructor'].includes(p.name)
    )
      throw new Error(`unsupported port name ${p.name}`);
    if (p.direction === 'input') {
      if (!uses.has(p.name)) throw new Error(`unused input ${p.name}`);
      inputs.push(p.name);
    } else {
      if (!byId.has(p.source) || (nandOnly && outputs.has(p.source)))
        throw new Error(`unsupported output alias ${p.name}`);
      use(p.source, p);
      if (outputs.has(p.source)) aliases.set(p.name, outputs.get(p.source));
      else outputs.set(p.source, p.name);
    }
  }
  const gates = [];
  const rails = new Map();
  for (const { id, op, args } of ordered) {
    if (op === 'zero' || (!nandOnly && op === 'one')) {
      if (!uses.has(id) || outputs.has(id))
        throw new Error(`${id}: unsupported constant output or unused constant`);
      rails.set(id, op === 'zero' ? 'GND' : 'VCC');
      continue;
    }
    let result = id;
    if (nandOnly) {
      if (op === 'not' && byId.get(args[0])?.op === 'and') continue;
      if (op === 'and') {
        const sinks = uses.get(id) ?? [];
        if (sinks.length !== 1 || sinks[0].op !== 'not')
          throw new Error(`${id}: AND must drive only one NOT`);
        result = sinks[0].id;
      } else if (op !== 'nand') throw new Error(`${id}: unsupported operation ${op}`);
    }
    const idle = !uses.has(result);
    const grounded = args.filter((arg) => rails.get(arg) === 'GND').length;
    if ((idle && grounded !== args.length) || (!idle && nandOnly && grounded))
      throw new Error(`${result}: expected live ${nandOnly ? 'NAND' : 'gate'} or grounded spare`);
    gates.push({
      op: nandOnly ? 'nand' : op,
      result,
      args,
      idle,
      sources: result === id ? [id] : [id, result],
    });
  }
  return { gates, inputs, outputs, aliases, rails };
}

function assemble(logic, mode, nandOnly) {
  const { gates, inputs, outputs, aliases, rails } = lower(logic, nandOnly);
  const contract = {
    module: logic.module,
    inputs,
    outputs: [...outputs.values(), ...aliases.keys()].sort(),
    ...(aliases.size && { outputAliases: Object.fromEntries(aliases) }),
    ground: 'GND',
    power: 'VCC',
    unused: [],
  };
  const reserved = new Set([...inputs, ...contract.outputs, contract.ground, contract.power]);
  const counters = { G: 0, N: 0, NC: 0 };
  function fresh(prefix) {
    let name;
    do name = prefix + ++counters[prefix];
    while (reserved.has(name));
    return name;
  }
  const signals = new Map([...inputs.map((name) => [name, name]), ...rails]);
  const components = [],
    units = {};
  // Keep one partially filled package per operation. Distinct nets may
  // fan out across arbitrarily many units, even within the same chip.
  const free = new Map();
  function allocate(op) {
    if (mode === 'gates') {
      const id = fresh('G');
      const chip = { id, type: 'logic_basic.' + op, device_class: 'logic_gate', terminals: {} };
      components.push(chip);
      return { id, chip, pads: { A: 'A', B: op === 'not' ? undefined : 'B', Y: 'Y' } };
    }
    if (!free.get(op)?.length) {
      const chip = newPackage('U' + (components.length + 1), op, contract);
      components.push(chip);
      free.set(
        op,
        Object.entries(chip.package_units).map(([unit, pads]) => ({
          id: chip.id + '.' + unit,
          chip,
          pads,
        })),
      );
    }
    return free.get(op).shift();
  }
  function connect({ id, chip, pads: { A, B, Y } }, gate) {
    const t = chip.terminals;
    units[id] = gate?.sources ?? [];
    if (!gate || gate.idle) {
      contract.unused.push(id);
      t[A] = contract.ground;
      if (B) t[B] = contract.ground;
      t[Y] = fresh('NC');
    } else {
      t[A] = signals.get(gate.args[0]);
      if (B) t[B] = signals.get(gate.args[1]);
      t[Y] = outputs.get(gate.result) ?? fresh('N');
      signals.set(gate.result, t[Y]);
    }
  }
  for (const gate of gates) connect(allocate(gate.op), gate);
  for (const slots of free.values()) for (const spare of slots) connect(spare);

  const wires = logicWires(components);
  const nets = Object.fromEntries(
    wires.map(({ net_labels: [name] }) => [name, { origin: 'generated' }]),
  );
  if (nets.GND) nets.GND.spice_ground = true;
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

/** Route each supported operation to an abstract symbol or its own PDIP-14 family. */
export function mapLogic(logic, { mode } = {}) {
  if (!['gates', 'packages'].includes(mode))
    throw new Error('expected mapping mode gates or packages');
  return assemble(logic, mode, false);
}

/** Legacy all-NAND target, including single-consumer AND/NOT folding. */
export function mapNand(logic) {
  return assemble(logic, 'packages', true);
}
