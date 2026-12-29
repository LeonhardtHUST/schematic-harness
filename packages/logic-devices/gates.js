import { canonicalLogicType, signalGatePins } from '../core/logic-styles.js';
import { topologicalNodes } from '../logic/index.js';
import { packageGates } from './sn74hc.js';

// A conceptual symbol has named pins and no model, package or supply pins.
export function conceptualGate(chip) {
  const { id, type, terminals } = chip;
  const op = type.split('.')[1];
  const names = signalGatePins(chip);
  if (!names || canonicalLogicType(type) !== type)
    throw new Error(`${id}: unsupported conceptual gate`);
  const inputs = names.slice(0, -1);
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

// Shared electrical projection. The service checks lifecycle and contract
// policy first. The browser uses its own IR to reconstruct the pin map.
export function projectLogic(ir, contract) {
  const aliases = new Map(Object.entries(contract.outputAliases ?? {}));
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
