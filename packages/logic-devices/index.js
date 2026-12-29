import { hasOpenQuestions } from '../core/crossing-targets.js';
import { requireRecord } from '../core/data.js';
import { analyzeIR } from '../core/topology.js';
import { projectLogic } from './gates.js';
export { conceptualGate } from './gates.js';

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
}

/** Extract all gates, including those outside the output cones. */
export function extractLogic(ir, contract) {
  validateSource(ir, contract);
  return projectLogic(ir, contract);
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
