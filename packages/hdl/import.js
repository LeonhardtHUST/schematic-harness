import { compareLogic } from '../equivalence/index.js';
import { checkPackage } from '../logic-devices/index.js';
import { mapLogic, mapNand } from '../logic-devices/map-logic.js';
import { readVerilog } from './read-verilog.js';

// Preserve source coordinates separately from physical pins. No compiler,
// simulator or SAT executable is ever started by this import path.
export function buildSchematic({ logic, origins }, mode) {
  const { ir, contract } = mode === 'nand' ? mapNand(logic) : mapLogic(logic, { mode });
  const rebuilt = checkPackage(ir, contract);
  const comparison = compareLogic(logic, rebuilt.logic);
  if (comparison.status === 'FAIL')
    throw Error('schematic mismatch: ' + JSON.stringify(comparison.counterexample));
  return { ir, contract, logic, origins, comparison, status: comparison.status };
}

export function importVerilog(source, mode) {
  const parsed = readVerilog(source);
  const { module, nodes, ports } = parsed.logic;
  // Bound interactive expansion before allocating a diagram. Each supported
  // package contains at most six gates. Rail constants require no component.
  const gates = nodes.filter((n) => n.op !== 'zero' && n.op !== 'one').length;
  if (gates > (mode === 'gates' ? 100 : 600)) throw Error('图稿超过 100 个器件的绘图上限');
  if (
    module.length > 500 ||
    ports.some((p) => p.name.length > 500) ||
    nodes.some((n) => n.id.length > 500)
  )
    throw Error('图稿标识符超过 500 个字符的绘图上限');
  const result = buildSchematic(parsed, mode);
  if (result.ir.components.length > 100) throw Error('图稿超过 100 个器件的绘图上限');
  return result;
}
