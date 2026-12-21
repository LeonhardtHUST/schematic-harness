import { has } from '../core/data.js';
import { resolvePower } from '../core/policies.js';
import { text } from './escape.js';

// TI SLCS005AH §4, PDIP-8. Validate supplied roles against the fixed pin table.
const UNITS = {
  A: { IN_PLUS: '3', IN_MINUS: '2', OUT: '1' },
  B: { IN_PLUS: '5', IN_MINUS: '6', OUT: '7' },
};
const SIGNALS = Object.values(UNITS).flatMap(Object.values);
const POWER = ['4', '8'];
const record = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const exactKeys = (v, keys) =>
  record(v) && Object.keys(v).length === keys.length && keys.every((key) => has(v, key));
const empty = (v) => v === undefined || exactKeys(v, []);

export function prepareLm393(component, ir, powerPresentation) {
  const reject = (message) => {
    throw Object.assign(new Error(`${component.id}: ${message}`), { code: 'RENDER_UNSUPPORTED' });
  };
  const mapped = (table, pins) =>
    exactKeys(table, pins) &&
    pins.every((pin) => {
      const net = table[pin];
      return typeof net === 'string' && net.trim() && has(ir.nets, net);
    });
  const { package_units, terminals, power_terminals, required_supply_pins } = component;
  if (
    component.device_class !== 'independently_powered_ic' ||
    component.device_kind !== 'oc_comparator' ||
    !empty(component.power_unit_connections) ||
    !empty(component.model)
  ) {
    reject('unsupported LM393P power or model configuration');
  }
  if (
    !exactKeys(package_units, Object.keys(UNITS)) ||
    Object.entries(UNITS).some(
      ([unit, pins]) =>
        !exactKeys(package_units[unit], Object.keys(pins)) ||
        Object.entries(pins).some(([role, pin]) => package_units[unit][role] !== pin),
    )
  )
    reject('LM393P requires the documented PDIP-8 pin map for units A and B');
  if (!mapped(terminals, SIGNALS)) reject('LM393P requires all six connected signal pins');
  if (
    !mapped(power_terminals, POWER) ||
    power_terminals['4'] === power_terminals['8'] ||
    !Array.isArray(required_supply_pins) ||
    required_supply_pins.length !== 2 ||
    !POWER.every((pin) => required_supply_pins.includes(pin))
  ) {
    reject('LM393P requires distinct connected supply pins 4 and 8');
  }
  text(component.id);
  for (const net of [...Object.values(terminals), ...Object.values(power_terminals)]) text(net);
  const power_presentation = resolvePower({
    ...powerPresentation,
    device_class: component.device_class,
    device_kind: component.device_kind,
  });
  const { supply_pins, shared_power_unit } = power_presentation.display;
  const engineering = power_presentation.diagram_context === 'engineering_schematic';
  if (engineering && supply_pins === 'hide' && shared_power_unit !== 'separate')
    reject(
      'an engineering schematic requires a visible separate supply unit when supply pins are hidden',
    );
  return {
    component,
    kind: 'lm393',
    terminals: { ...terminals },
    power_terminals: { ...power_terminals },
    package_units: structuredClone(package_units),
    power_presentation,
    supply_pins_rendered: supply_pins === 'show' || engineering,
  };
}
