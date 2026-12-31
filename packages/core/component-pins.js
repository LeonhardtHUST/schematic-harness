import { checkAds8681wRoles } from './ads8681w-roles.js';
import { has } from './data.js';

// Shared by Reader review and drawing. A pin table constrains connections,
// independently of the selected presentation, model or drawing backend.
const exactKeys = (v, keys) =>
  v !== null &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  Object.keys(v).length === keys.length &&
  keys.every((key) => has(v, key));
const empty = (v) => v === undefined || exactKeys(v, []);
const connected = (table, pins, nets) =>
  exactKeys(table, pins) &&
  pins.every((pin) => {
    const net = table[pin];
    return typeof net === 'string' && net.trim() && has(nets, net);
  });
const exactSupplies = (required, pins) =>
  Array.isArray(required) &&
  required.length === pins.length &&
  pins.every((pin) => required.includes(pin));

// TI SLCS005AH §4, PDIP-8.
const LM_UNITS = {
  A: { IN_PLUS: '3', IN_MINUS: '2', OUT: '1' },
  B: { IN_PLUS: '5', IN_MINUS: '6', OUT: '7' },
};
const LM_SIGNALS = Object.values(LM_UNITS).flatMap(Object.values);
const LM_POWER = ['4', '8'];

export function checkLm393Pins(component, nets, reject) {
  const { package_units, terminals, power_terminals, required_supply_pins } = component;
  if (
    component.type !== 'analog.comparator' ||
    !empty(component.power_unit_connections) ||
    !exactKeys(package_units, Object.keys(LM_UNITS)) ||
    Object.entries(LM_UNITS).some(
      ([unit, pins]) =>
        !exactKeys(package_units[unit], Object.keys(pins)) ||
        Object.entries(pins).some(([role, pin]) => package_units[unit][role] !== pin),
    )
  )
    reject('LM393P requires the documented PDIP-8 pin map for units A and B');
  if (!connected(terminals, LM_SIGNALS, nets))
    reject('LM393P requires all six connected signal pins');
  if (
    !connected(power_terminals, LM_POWER, nets) ||
    power_terminals['4'] === power_terminals['8'] ||
    !exactSupplies(required_supply_pins, LM_POWER)
  )
    reject('LM393P requires distinct connected supply pins 4 and 8');
}

const ADC_SIGNALS = ['2', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13'];
export const ADC_POWER = Object.freeze(['1', '3', '14', '15', '16']);

export function checkAds8681wPins(component, nets, reject) {
  if (
    component.type !== 'mixed_signal.adc' ||
    !empty(component.package_units) ||
    !empty(component.power_unit_connections) ||
    !connected(component.terminals, ADC_SIGNALS, nets) ||
    !connected(component.power_terminals, ADC_POWER, nets)
  )
    reject('ADS8681W requires exactly all 16 connected numbered RUM pins');
  if (!exactSupplies(component.required_supply_pins, ADC_POWER))
    reject('ADS8681W requires all five supply and return pins');
  const findings = checkAds8681wRoles(component, nets);
  if (findings.some(({ severity }) => severity === 'error'))
    reject('ADS8681W pin roles or domain connectivity are inconsistent');
  return findings;
}

export const TWO_PIN_CODES = Object.freeze({
  'passive.resistor': 'R',
  'passive.capacitor': 'C',
  'passive.inductor': 'L',
  'energy.dc_voltage_source': 'V',
  'energy.dc_current_source': 'I',
});
const OPAMP_POWER = ['V_PLUS', 'V_MINUS'];

export function checkGenericPins(component, nets, reject) {
  const { type, terminals, power_terminals, required_supply_pins = [] } = component;
  const opamp = type === 'analog.opamp';
  const terminal = type === 'connector.terminal';
  if (!opamp && !terminal && type !== 'switch_control.spst' && !has(TWO_PIN_CODES, type)) return;
  // Preserve literal polarity keys in the Reader transcription and all exports.
  const polarity = ['+', '-'];
  const signalPins =
    type === 'energy.dc_voltage_source' && exactKeys(terminals, polarity)
      ? polarity
      : opamp
        ? ['IN_PLUS', 'IN_MINUS', 'OUT']
        : terminal
          ? ['1']
          : ['1', '2'];
  if (!connected(terminals, signalPins, nets))
    reject(`requires exactly connected terminals ${signalPins.join(', ')}`);
  if ((!opamp && !empty(power_terminals)) || !empty(component.power_unit_connections))
    reject('unexpected power terminals');
  if (opamp) {
    if (!connected(power_terminals, OPAMP_POWER, nets))
      reject('requires exactly connected supply terminals V_PLUS, V_MINUS');
    if (
      !Array.isArray(required_supply_pins) ||
      required_supply_pins.some((pin) => !OPAMP_POWER.includes(pin))
    )
      reject('unsupported op amp supply configuration');
  }
  return signalPins;
}
