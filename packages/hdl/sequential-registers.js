import { checkRegisters } from '../logic-devices/registers.js';
import { topologicalNodes } from '../logic/index.js';
import { bitLabel } from '../logic/sequential-vector.js';
import { driver } from './index.js';
import { validSequentialName } from './sequential.js';

// The companion SN74HC74N module is supplied separately by the simulator.
// Its positional ports 1..14 are the package pins, including both rails.
export function emitRegisterBank(ir, bank) {
  checkRegisters(ir, bank);
  const vector = ir.ir_version === 'sequential-vector/1.0';
  const core = vector ? ir.core : ir;
  const { logic } = core;
  const directions = new Map(logic.ports.map((p) => [p.name, p.direction]));
  const ports = vector
    ? ir.ports
    : core.portOrder.map((name) => ({
        name,
        direction: directions.get(name) ?? 'input',
        left: null,
        bits: [{ name, index: null }],
      }));
  const occupied = new Set([logic.module, ...ports.map((p) => p.name)]);
  for (const name of occupied)
    if (!validSequentialName(name) || name === 'SN74HC74N')
      throw Error('Unsupported register bank name ' + name);
  let n = 0;
  const fresh = () => {
    let name;
    do name = '_chip' + n++;
    while (occupied.has(name));
    return name;
  };
  const declarations = ports.map(
    (p) =>
      p.direction +
      ' wire ' +
      (p.left === null ? '' : '[' + p.left + ':' + p.right + '] ') +
      p.name,
  );
  const lines = ['module ' + logic.module + '(' + declarations.join(', ') + ');'];
  const ids = new Map([
    ['VCC', "1'b1"],
    ['GND', "1'b0"],
  ]);
  const outputs = new Map();
  for (const port of ports)
    for (const bit of port.bits)
      (port.direction === 'input' ? ids : outputs).set(bit.name, bitLabel(port, bit));
  const gates = topologicalNodes(logic);
  function wire(name) {
    if (ids.has(name)) throw Error('Duplicate wire ' + name);
    const id = fresh();
    ids.set(name, id);
    lines.push('  wire ' + id + ';');
  }
  for (const r of core.registers) wire(r.name);
  for (const n of gates) wire(n.id);
  for (const part of bank.components)
    for (const net of Object.values(part.terminals)) if (net.startsWith('$nc_')) wire(net);
  for (const node of gates)
    lines.push(
      '  ' +
        driver(
          'assign',
          node.op,
          ids.get(node.id),
          node.args.map((a) => ids.get(a)),
        ),
    );
  for (const p of logic.ports)
    if (outputs.has(p.name))
      lines.push('  assign ' + outputs.get(p.name) + ' = ' + ids.get(p.source) + ';');
  for (const part of bank.components) {
    const nets = Array.from({ length: 14 }, (_, i) => ids.get(part.terminals[i + 1]));
    if (nets.some((net) => net === undefined)) throw Error('Unresolved package terminal');
    lines.push(
      '  SN74HC74N ' + (occupied.has(part.id) ? fresh() : part.id) + '(' + nets.join(', ') + ');',
    );
  }
  lines.push('endmodule', '');
  return lines.join('\n');
}
