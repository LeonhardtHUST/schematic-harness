import { dataKeys, record } from '../logic/data.js';
import { validateSequentialIR } from '../logic/sequential.js';
import { validateSequentialVector, bitLabel } from '../logic/sequential-vector.js';

// TI SCLS094F, p.3 package N (PDIP-14), p.11 table 8-1.
// CLR and PRE are active low. A low on both is excluded by construction.
const roles = [
  { CLR: 1, D: 2, CLK: 3, PRE: 4, Q: 5, QN: 6 },
  { CLR: 13, D: 12, CLK: 11, PRE: 10, Q: 9, QN: 8 },
];
const pins = Array.from({ length: 14 }, (_, i) => String(i + 1));
const model = 'SN74HC74N';
const spare = (id, pin) => '$nc_' + id + '_' + pin;

function describe(ir) {
  const vector =
    Object.getOwnPropertyDescriptor(ir, 'ir_version')?.value === 'sequential-vector/1.0';
  const core = vector ? validateSequentialVector(ir).core : validateSequentialIR(ir);
  if (core.clock.edge !== 'posedge') throw Error(model + ' requires a rising clock edge');
  if (core.reset.kind !== 'async' || core.reset.active !== 0)
    throw Error(model + ' requires an active-low asynchronous reset');
  const names = [
    core.clock.name,
    core.reset.name,
    ...core.logic.ports.map((p) => p.name),
    ...core.logic.nodes.map((n) => n.id),
  ];
  if (names.some((name) => name === 'VCC' || name === 'GND' || name.startsWith('$nc_')))
    throw Error('Reserved register supply or spare net name');
  const labels = vector
    ? ir.state.flatMap((bus) => bus.bits.map((bit) => bitLabel(bus, bit)))
    : core.registers.map((r) => r.name);
  const sources = new Map(core.logic.ports.map((p) => [p.name, p.source]));
  return { core, labels, sources };
}

// This is a register-bank netlist. Names of D drivers and Q wires refer
// directly to the corresponding combinational Logic IR, including aliases.
export function mapRegisters(ir) {
  const { core, sources } = describe(ir);
  const components = [];
  for (let i = 0; i < core.registers.length; i += 2) {
    const id = 'U' + (components.length + 1);
    const terminals = { 7: 'GND', 14: 'VCC' };
    for (const [offset, p] of roles.entries()) {
      const reg = core.registers[i + offset];
      terminals[p.CLR] = reg?.reset === 0 ? core.reset.name : 'VCC';
      terminals[p.PRE] = reg?.reset === 1 ? core.reset.name : 'VCC';
      terminals[p.CLK] = reg ? core.clock.name : 'GND';
      terminals[p.D] = reg ? sources.get(reg.next) : 'GND';
      terminals[p.Q] = reg ? reg.name : spare(id, p.Q);
      terminals[p.QN] = spare(id, p.QN);
    }
    components.push({ id, value: model, terminals });
  }
  return { format: 'register-bank/1.0', module: core.logic.module, components };
}

// Validate actual numbered terminals against both the pin table and the
// requested register cut. Do not trust application-supplied role names.
export function checkRegisters(ir, bank) {
  const { core, labels, sources } = describe(ir);
  record(bank, 'bank', ['format', 'module', 'components']);
  if (bank.format !== 'register-bank/1.0' || bank.module !== core.logic.module)
    throw Error('Wrong register bank version or module');
  dataKeys(bank.components, 'bank.components', true);
  if (bank.components.length !== Math.ceil(core.registers.length / 2))
    throw Error('Incorrect register package count');
  const bits = [],
    unused = [];
  for (const [i, part] of bank.components.entries()) {
    const id = 'U' + (i + 1);
    record(part, id, ['id', 'value', 'terminals']);
    if (part.id !== id || part.value !== model) throw Error('Expected ' + model + ' at ' + id);
    record(part.terminals, id + '.terminals', pins);
    function requirePin(pin, net) {
      if (part.terminals[pin] !== net) throw Error(id + '.' + pin + ': expected ' + net);
    }
    requirePin(7, 'GND');
    requirePin(14, 'VCC');
    for (const [offset, p] of roles.entries()) {
      const index = 2 * i + offset;
      const reg = core.registers[index];
      const unit = id + (offset ? '.B' : '.A');
      requirePin(p.QN, spare(id, p.QN));
      if (!reg) {
        for (const pin of [p.CLR, p.PRE]) requirePin(pin, 'VCC');
        for (const pin of [p.D, p.CLK]) requirePin(pin, 'GND');
        requirePin(p.Q, spare(id, p.Q));
        unused.push(unit);
        continue;
      }
      requirePin(p.CLK, core.clock.name);
      requirePin(p.Q, reg.name);
      requirePin(p.D, sources.get(reg.next));
      requirePin(reg.reset ? p.PRE : p.CLR, core.reset.name);
      requirePin(reg.reset ? p.CLR : p.PRE, 'VCC');
      bits.push({
        signal: labels[index],
        unit,
        pins: { ...p },
        next: reg.next,
        q: part.terminals[p.Q],
        driver: part.terminals[p.D],
        clock: part.terminals[p.CLK],
        reset: part.terminals[p.PRE] === core.reset.name ? 1 : 0,
      });
    }
  }
  return { bits, unused };
}
