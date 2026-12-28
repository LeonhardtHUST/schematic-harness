import { canonicalLogicType, GATE_REFERENCES } from '../core/logic-styles.js';

// Review scopes describe the drawn variant, never an approval or an IR observation.
// IDs and edition-specific page numbers are resolved in docs/standards-audit.
const functions = new Map([
  ['passive.resistor', 'S00555'],
  ['passive.capacitor', 'S00567'],
  ['passive.inductor', 'S00583'],
  ['energy.dc_voltage_source', 'S00206'],
  ['energy.dc_current_source', 'S00205'],
  ['switch_control.spst', 'S00227'],
  ['connector.terminal', 'S00017'],
  ['analog.opamp', 'S01782'],
  ['analog.comparator', 'S01801'],
  ['mixed_signal.adc', 'S01793'],
  ['logic_sequential.d_flip_flop', 'S01665'],
]);

export function symbolReference({ component, origin, logic_shape }) {
  const type = canonicalLogicType(component.type);
  const gate = Object.hasOwn(GATE_REFERENCES, type) && GATE_REFERENCES[type];
  const id = gate?.id ?? functions.get(type);
  if (!id) return null;
  if (Object.keys(component.package_units ?? {}).length || type === 'mixed_signal.adc') {
    return { status: 'package', refs: [id] };
  }
  if (gate) {
    const rectangular = logic_shape === 'rectangular';
    const refs = rectangular ? [id] : ['IEEE91:' + gate.outline, 'A00348'];
    if (gate.bubble) refs.push(rectangular ? 'S01467' : 'IEEE91:3.1-2');
    return { status: 'partial', refs };
  }
  const ieee =
    origin.system === 'IEEE' || (origin.system === null && origin.compliance === 'legacy-ieee');
  if (ieee && type === 'passive.capacitor') return { status: 'partial', refs: ['IEEE315:2.2.1'] };
  if (ieee && type === 'passive.inductor')
    return { status: 'partial', refs: ['IEEE315:6.2.1', 'IEEE315A:6.2.1'] };
  if (ieee && type === 'passive.resistor') return { status: 'partial', refs: ['IEEE315:2.1.1'] };
  if (ieee && (type.startsWith('energy.') || type === 'analog.opamp')) {
    return { status: 'compatibility', refs: [] };
  }
  if (type === 'switch_control.spst' && component.state !== 'closed') {
    return { status: 'partial', refs: ['IEEE315:4.3.2'] };
  }
  return { status: type === 'switch_control.spst' ? 'state' : 'partial', refs: [id] };
}
