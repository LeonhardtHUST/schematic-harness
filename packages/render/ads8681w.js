import { has } from '../core/data.js';
import { checkAds8681wRoles } from '../core/ads8681w-roles.js';
import { resolvePower } from '../core/policies.js';
import { text } from './escape.js';

const SIGNALS = ['2', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13'];
const POWER = ['1', '3', '14', '15', '16'];
const record = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const exact = (v, keys) =>
  record(v) && Object.keys(v).length === keys.length && keys.every((key) => has(v, key));
const empty = (v) => v === undefined || exact(v, []);

export function prepareAds8681w(component, ir, powerPresentation) {
  const reject = (message) => {
    throw Object.assign(new Error(`${component.id}: ${message}`), { code: 'RENDER_UNSUPPORTED' });
  };
  if (
    component.device_kind !== 'adc' ||
    component.device_class !== 'independently_powered_ic' ||
    !empty(component.model) ||
    !empty(component.package_units) ||
    !empty(component.power_unit_connections) ||
    (component.pins_unobserved !== undefined &&
      (!Array.isArray(component.pins_unobserved) || component.pins_unobserved.length))
  )
    reject('unsupported ADS8681W model or hidden-pin configuration');
  for (const [table, pins] of [
    [component.terminals, SIGNALS],
    [component.power_terminals, POWER],
  ]) {
    if (
      !exact(table, pins) ||
      pins.some(
        (pin) => typeof table[pin] !== 'string' || !table[pin].trim() || !has(ir.nets, table[pin]),
      )
    )
      reject('ADS8681W requires exactly all 16 connected numbered RUM pins');
  }
  if (
    !Array.isArray(component.required_supply_pins) ||
    component.required_supply_pins.length !== POWER.length ||
    !POWER.every((pin) => component.required_supply_pins.includes(pin))
  )
    reject('ADS8681W requires all five supply and return pins');
  const findings = checkAds8681wRoles(component, ir.nets);
  if (findings.some(({ severity }) => severity === 'error'))
    reject('ADS8681W pin roles or domain connectivity are inconsistent');
  text(component.id);
  for (const net of [
    ...Object.values(component.terminals),
    ...Object.values(component.power_terminals),
  ])
    text(net);
  const power_presentation = resolvePower({
    ...powerPresentation,
    device_class: component.device_class,
    device_kind: component.device_kind,
  });
  const display = power_presentation.display;
  if (
    ['engineering_schematic', 'spice_simulation'].includes(power_presentation.diagram_context) &&
    (display.supply_pins === 'hide' || display.reference_voltage_pins === 'hide')
  )
    reject('engineering and SPICE contexts require visible supply and reference pins');
  // Other controls remain policy metadata; no omitted rails, decoupling, or
  // separate package-power unit is claimed by this domain-row preview.
  return {
    component,
    kind: 'ads8681w',
    terminals: { ...component.terminals },
    power_terminals: { ...component.power_terminals },
    terminal_roles: { ...component.terminal_roles },
    power_presentation,
    supply_pins_rendered: display.supply_pins === 'show',
    reference_voltage_pins_rendered: display.reference_voltage_pins === 'show',
    adc_warnings: findings.map(({ message }) => message),
  };
}

export function ads8681wVisibleDomains(row) {
  return [
    ['analog', ['5', '6']],
    ['digital', ['7', '8', '9', '10', '11', '12', '13']],
    ['power', row.supply_pins_rendered ? POWER : []],
    ['reference', row.reference_voltage_pins_rendered ? ['2', '4'] : ['4']],
  ];
}
