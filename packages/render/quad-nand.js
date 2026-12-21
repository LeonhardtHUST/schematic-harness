import { has } from '../core/data.js';
import { resolvePower } from '../core/policies.js';
import { text } from './escape.js';

// TI SN74HC00, Table 5-1, package N (PDIP-14). Do not use an IR-provided
// role-to-pin mapping unless it agrees with this specific package.
const UNITS = {
  A: { A: '1', B: '2', Y: '3' },
  B: { A: '4', B: '5', Y: '6' },
  C: { A: '9', B: '10', Y: '8' },
  D: { A: '12', B: '13', Y: '11' },
};
const SIGNALS = Object.values(UNITS).flatMap(Object.values);
const SUPPLIES = ['7', '14'];
const record = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const exactKeys = (x, keys) =>
  record(x) && Object.keys(x).length === keys.length && keys.every((k) => has(x, k));
const empty = (x) => x === undefined || (record(x) && Object.keys(x).length === 0);

export function prepareQuadNand(component, ir, powerPresentation) {
  const reject = (message) => {
    throw Object.assign(new Error(`${component.id}: ${message}`), { code: 'RENDER_UNSUPPORTED' });
  };
  const mapped = (table, pins) =>
    exactKeys(table, pins) &&
    pins.every((pin) => {
      const net = table[pin];
      return typeof net === 'string' && net.trim() && has(ir.nets, net);
    });
  const { package_units, power_unit_connections, required_supply_pins, terminals } = component;
  if (
    component.device_class !== 'independently_powered_ic' ||
    component.device_kind !== 'logic_gate_ic' ||
    !empty(component.power_terminals) ||
    !empty(component.model)
  ) {
    reject('unsupported SN74HC00N power or model configuration');
  }
  if (
    !exactKeys(package_units, Object.keys(UNITS)) ||
    Object.entries(UNITS).some(
      ([unit, pins]) =>
        !exactKeys(package_units[unit], Object.keys(pins)) ||
        Object.entries(pins).some(([role, pin]) => package_units[unit][role] !== pin),
    )
  )
    reject('SN74HC00N requires the documented PDIP-14 pin map for units A–D');
  if (!mapped(terminals, SIGNALS)) reject('SN74HC00N requires all 12 connected signal pins');
  if (
    !mapped(power_unit_connections, SUPPLIES) ||
    power_unit_connections['7'] === power_unit_connections['14'] ||
    !Array.isArray(required_supply_pins) ||
    required_supply_pins.length !== 2 ||
    !SUPPLIES.every((pin) => required_supply_pins.includes(pin))
  ) {
    reject('SN74HC00N requires distinct connected supply pins 7 and 14');
  }
  for (const net of [...Object.values(terminals), ...Object.values(power_unit_connections)])
    text(net);
  text(component.id);
  const power_presentation = resolvePower({
    ...powerPresentation,
    device_class: component.device_class,
    device_kind: component.device_kind,
  });
  const { supply_pins, shared_power_unit } = power_presentation.display;
  const engineering = power_presentation.diagram_context === 'engineering_schematic';
  if (engineering && supply_pins === 'hide' && shared_power_unit !== 'separate')
    reject(
      'an engineering schematic requires a visible separate supply unit when supply pins are hidden on gates',
    );
  return {
    component,
    kind: 'quad-nand',
    terminals: { ...terminals },
    package_units: structuredClone(package_units),
    power_unit_connections: { ...power_unit_connections },
    power_presentation,
    supply_pins_rendered: supply_pins === 'show' || engineering,
  };
}
