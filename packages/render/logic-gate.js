import { has, requireRecord } from '../core/data.js';
import { standaloneGate, LOGIC_STYLES } from '../core/logic-styles.js';
import { resolvePower } from '../core/policies.js';
import { text } from './escape.js';

const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const empty = (value) => value === undefined || (record(value) && Object.keys(value).length === 0);

/** Resolve a render-only override against the validated IR, never device observations. */
export function logicInstanceOverrides(components, input) {
  const reject = () => {
    throw Object.assign(
      new Error(
        'symbol instance overrides require an exact standalone gate reference and complete candidate style',
      ),
      { code: 'RENDER_INSTANCE_OVERRIDE_INVALID' },
    );
  };
  try {
    requireRecord(input, 'symbol_instance_overrides');
  } catch {
    reject();
  }
  const allowed = new Set(components.filter(standaloneGate).map(({ id }) => id));
  const override = new Map();
  const fields = ['system', 'standard', 'style'];
  for (const [id, style] of Object.entries(input)) {
    if (!allowed.has(id) || !record(style) || Object.keys(style).length !== fields.length) reject();
    const choice = Object.values(LOGIC_STYLES).find((candidate) =>
      fields.every((key) => has(style, key) && style[key] === candidate[key]),
    );
    if (!choice) reject();
    override.set(id, choice);
  }
  return override;
}

export function prepareLogicGate(component, ir, origin, powerPresentation) {
  const reject = () => {
    throw Object.assign(
      new Error(
        `${component.id}: unsupported conceptual logic gate configuration or symbol mapping`,
      ),
      { code: 'RENDER_UNSUPPORTED' },
    );
  };
  // A provisional drawing may explicitly leave supply names unobserved.
  // The render entry point forbids all source exports in that state.
  const missing = component.pins_unobserved;
  if (
    missing !== undefined &&
    (!Array.isArray(missing) ||
      (missing.length &&
        (!['draft', 'provisional'].includes(ir.read_status) ||
          !missing.every((pin) => pin === 'VCC' || pin === 'GND'))))
  )
    reject();
  const pins = component.type === 'logic_basic.not' ? ['A', 'Y'] : ['A', 'B', 'Y'];
  if (
    !record(component.terminals) ||
    Object.keys(component.terminals).length !== pins.length ||
    pins.some(
      (pin) =>
        !has(component.terminals, pin) ||
        typeof component.terminals[pin] !== 'string' ||
        !component.terminals[pin].trim() ||
        !has(ir.nets, component.terminals[pin]),
    )
  )
    reject();
  if (
    (component.device_class !== undefined &&
      !['logic', 'logic_gate'].includes(component.device_class)) ||
    component.package_id !== undefined ||
    component.spice_value !== undefined ||
    (component.value !== undefined && component.value !== null && component.value !== '') ||
    !empty(component.power_terminals) ||
    !empty(component.power_unit_connections) ||
    !empty(component.package_units) ||
    !empty(component.model) ||
    (component.required_supply_pins !== undefined &&
      (!Array.isArray(component.required_supply_pins) || component.required_supply_pins.length))
  )
    reject();
  const logic_shape =
    origin.system === 'IEEE'
      ? 'distinctive-shape'
      : ['IEC', 'GB/T'].includes(origin.system)
        ? 'rectangular'
        : null;
  if (!logic_shape || !['default', logic_shape].includes(origin.style)) reject();
  text(component.id);
  for (const net of Object.values(component.terminals)) text(net);
  return {
    component,
    kind: 'logic-gate',
    logic_shape,
    terminals: { ...component.terminals },
    origin,
    power_presentation: resolvePower({
      ...powerPresentation,
      device_class: 'supply_isolation_special',
      device_kind: component.device_kind ?? null,
    }),
  };
}
