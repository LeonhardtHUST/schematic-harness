import { crossingTargetOwners } from '../core/crossing-targets.js';
import { requireRecord } from '../core/data.js';
import { analyzeIR } from '../core/topology.js';
import { topologicalNodes } from '../logic/index.js';
import { packageGates } from './sn74hc.js';

// The protocol verifies the session-issued records. Here verify their meaning
// for the electrical graph, retaining the history of resolved observations.
function hasOpenQuestions(ir) {
  if (!ir.uncertainties?.length) return false;
  const crossings = new Map((ir.observations?.crossings ?? []).map((x) => [x.id, x]));
  const owners = crossingTargetOwners(crossings.keys());
  return ir.uncertainties.some(({ target, resolution_status }) => {
    const crossing = crossings.get(owners.get(target));
    return (
      !crossing?.user_confirmation ||
      !['connected', 'disconnected'].includes(resolution_status) ||
      crossing.resolution !== resolution_status
    );
  });
}

function validateSource(ir, contract) {
  const report = analyzeIR(ir);
  if (!report.valid) throw new Error('IR errors: ' + report.errors.join('; '));
  const imageDerived =
    ['photo', 'scan', 'screenshot'].includes(ir.source.kind) ||
    Object.hasOwn(ir.provenance ?? {}, 'reader');
  if (
    !report.topology.safe_for_full_netlist ||
    !(
      ['verified', 'author-confirmed'].includes(ir.read_status) ||
      (ir.read_status === 'born-digital' && !imageDerived)
    ) ||
    hasOpenQuestions(ir) ||
    ir.components.some((chip) => chip.pins_unobserved?.length)
  )
    throw new Error('unresolved schematic connectivity or unreviewed source');
  if (!ir.components.length) throw new Error('no digital components');

  requireRecord(contract, 'digital interface');
  const fields = ['module', 'inputs', 'outputs', 'ground', 'power', 'unused'];
  for (const field of Object.keys(contract))
    if (!fields.includes(field) && field !== 'outputAliases')
      throw new Error(`unknown digital interface field ${field}`);
  for (const field of fields)
    if (!Object.hasOwn(contract, field))
      throw new Error(`missing digital interface field ${field}`);
  const { inputs, outputs, ground, power, unused } = contract;
  if (
    !Array.isArray(inputs) ||
    !Array.isArray(outputs) ||
    !outputs.length ||
    !Array.isArray(unused)
  )
    throw new Error('expected input, output and unused unit lists');
  const nets = [...inputs, ...outputs, ground, power];
  if (new Set(nets).size !== nets.length) throw new Error('ports and supply nets must be distinct');
  // An alias adds a port to a physical output, never another wire or driver.
  // Resolve only one hop and do not let an alias mask a real net (even a spare).
  const aliases = new Map();
  if (Object.hasOwn(contract, 'outputAliases')) {
    const table = requireRecord(contract.outputAliases, 'outputAliases');
    const declared = new Set(outputs);
    for (const [port, net] of Object.entries(table)) {
      if (
        !declared.has(port) ||
        Object.hasOwn(ir.nets, port) ||
        typeof net !== 'string' ||
        !declared.has(net) ||
        Object.hasOwn(table, net)
      )
        throw new Error(`invalid output alias ${port}: expected an unshadowed primary output`);
      aliases.set(port, net);
    }
  }
  const conceptual = ir.components.every((c) => c.device_class === 'logic_gate');
  for (const net of nets)
    if (
      typeof net !== 'string' ||
      !net.trim() ||
      (!aliases.has(net) &&
        !Object.hasOwn(ir.nets, net) &&
        !(conceptual && (net === ground || net === power)))
    )
      throw new Error(`missing or undeclared interface net ${net}`);
  return aliases;
}

// A conceptual symbol has named pins and no model, package or supply pins.
export function conceptualGate(chip) {
  const { id, type, terminals } = chip;
  const op = type.split('.')[1];
  if (
    !/^logic_basic\.(and|nand|or|nor|xor|not)$/.test(type) ||
    [
      'value',
      'model',
      'spice_value',
      'device_kind',
      'package_id',
      'package_units',
      'power_terminals',
      'power_unit_connections',
      'required_supply_pins',
    ].some((key) => Object.hasOwn(chip, key))
  )
    throw new Error(`${id}: unsupported conceptual gate`);
  const inputs = op === 'not' ? ['A'] : ['A', 'B'];
  const names = [...inputs, 'Y'];
  if (
    Object.keys(terminals).length !== names.length ||
    names.some((key) => !terminals[key]?.trim())
  )
    throw new Error(`${id}: expected pins ${names.join(', ')}`);
  return {
    id,
    op,
    inputs,
    origin: {
      component: id,
      pins: Object.fromEntries(names.map((name) => [name, name])),
      inputNets: inputs.map((pin) => terminals[pin]),
      net: terminals.Y,
    },
  };
}

/** Extract all gates, including those outside the output cones. */
export function extractLogic(ir, contract) {
  const aliases = validateSource(ir, contract);
  const { module, inputs, outputs, ground, power, unused } = contract;
  const gates = ir.components.flatMap((chip) =>
    chip.device_class === 'logic_gate' ? conceptualGate(chip) : packageGates(chip, contract),
  );
  const origins = new Map(gates.map(({ id, origin }) => [id, origin]));
  if (new Set(unused).size !== unused.length || unused.some((id) => !origins.has(id)))
    throw new Error('duplicate or unknown unused unit');

  // Register every driver before resolving inputs. Package order is immaterial.
  const drivers = new Map([...inputs, ground, power].map((net) => [net, net]));
  for (const {
    id,
    origin: { net },
  } of gates) {
    if (drivers.has(net)) throw new Error(`${net}: multiple drivers ${drivers.get(net)} and ${id}`);
    drivers.set(net, id);
  }
  function source(net, location) {
    if (!drivers.has(net)) throw new Error(`${location}: undriven net ${net}`);
    return drivers.get(net);
  }
  const ports = [
    ...inputs.map((name) => ({ name, direction: 'input', width: 1 })),
    ...outputs.map((name) => ({
      name,
      direction: 'output',
      width: 1,
      source: source(aliases.get(name) ?? name, name),
    })),
  ];
  const nodes = gates.map(({ id, op, inputs: pins, origin }) => ({
    id,
    op,
    args: origin.inputNets.map((net, i) => source(net, origin.component + '.' + pins[i])),
  }));
  for (const [net, op] of [
    [ground, 'zero'],
    [power, 'one'],
  ]) {
    if (!gates.some(({ origin }) => origin.inputNets.includes(net))) continue;
    nodes.push({ id: net, op, args: [] });
    origins.set(net, { net });
  }
  const logic = { ir_version: 'logic-ir/1.0', module, ports, nodes };
  logic.nodes = topologicalNodes(logic);
  return { logic, origins: Object.fromEntries(logic.nodes.map(({ id }) => [id, origins.get(id)])) };
}

/** Check the grounded-unused-input policy separately from output equivalence. */
export function checkPackage(ir, contract) {
  const result = extractLogic(ir, contract);
  const unused = new Set(contract.unused);
  const used = new Set();
  for (const port of result.logic.ports)
    if (port.direction === 'output') used.add(result.origins[port.source].net);
  for (const origin of Object.values(result.origins))
    for (const net of origin.inputNets ?? []) used.add(net);
  for (const [id, origin] of Object.entries(result.origins)) {
    if (!origin.component) continue;
    if (unused.has(id)) {
      if (used.has(origin.net)) throw new Error(`${id}: unused output drives ${origin.net}`);
      const badInput = origin.inputNets.findIndex((net) => net !== contract.ground);
      if (badInput !== -1) {
        const pin = badInput === 0 ? origin.pins.A : origin.pins.B;
        throw new Error(
          `${origin.component}.${pin}: unused input must connect to ${contract.ground}`,
        );
      }
    } else if (!used.has(origin.net))
      throw new Error(`${id}: undeclared unused output ${origin.net}`);
  }
  return result;
}
