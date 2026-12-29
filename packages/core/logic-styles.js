// Non-strict layout choices. A family/style pair never grants a glyph audit.
export const LOGIC_STYLES = Object.freeze({
  ieee: Object.freeze({
    system: 'IEEE',
    standard: 'IEEE/ANSI 91/91a-1991',
    style: 'distinctive-shape',
  }),
  iec: Object.freeze({ system: 'IEC', standard: 'IEC 60617:2026 DB', style: 'rectangular' }),
  gbt: Object.freeze({ system: 'GB/T', standard: 'GB/T 4728.12-2022', style: 'rectangular' }),
});
export const LOGIC_CATEGORY = 'logic_basic';
// Only two-input gates (one input for NOT). IEEE NOR uses the OR outline
// with logical negation, not the polarity marker in the numbered example.
export const GATE_REFERENCES = Object.freeze({
  'logic_basic.and': { id: 'S01567', mark: '&', outline: '5.1-3' },
  'logic_basic.or': { id: 'S01566', mark: '≥1', outline: '5.1-1' },
  'logic_basic.xor': { id: 'S01574', mark: '=1', outline: '5.1-11' },
  'logic_basic.not': { id: 'S01576', mark: '1', bubble: true, outline: '5.1-13' },
  'logic_basic.nand': { id: 'S01579', mark: '&', bubble: true, outline: '5.1-17' },
  'logic_basic.nor': { id: 'S01580', mark: '≥1', bubble: true, outline: '5.1-1' },
});
export const LOGIC_GATE_TYPES = Object.freeze(Object.keys(GATE_REFERENCES));
const aliases = new Map(
  LOGIC_GATE_TYPES.map((type) => [type.replace('logic_basic.', 'logic.'), type]),
);
export const canonicalLogicType = (type) => aliases.get(type) ?? type;

// Reader aliases may describe abstract gates. Never hide a physical part or a signal pin.
const deviceFields = [
  'value',
  'model',
  'spice_value',
  'device_kind',
  'package_id',
  'package_units',
  'power_terminals',
  'power_unit_connections',
  'required_supply_pins',
];
export function signalGatePins(chip) {
  const type = canonicalLogicType(chip.type);
  if (!LOGIC_GATE_TYPES.includes(type) || deviceFields.some((key) => Object.hasOwn(chip, key)))
    return null;
  return type === 'logic_basic.not' ? ['A', 'Y'] : ['A', 'B', 'Y'];
}
export function unobservedSupplies(missing = []) {
  return (
    Array.isArray(missing) &&
    new Set(missing).size === missing.length &&
    (missing.every((pin) => pin === 'VCC' || pin === 'GND') ||
      (missing.length === 2 && missing.includes('power') && missing.includes('return')))
  );
}

export function needsGateReview(chip) {
  return (
    chip.device_class !== 'logic_gate' ||
    chip.type !== canonicalLogicType(chip.type) ||
    !!chip.pins_unobserved?.length
  );
}
export function canReviewAsGate(chip) {
  const pins = signalGatePins(chip);
  const missing = chip.pins_unobserved === undefined ? [] : chip.pins_unobserved;
  return (
    !!pins &&
    [undefined, 'logic', 'logic_gate'].includes(chip.device_class) &&
    Object.keys(chip.terminals ?? {}).length === pins.length &&
    pins.every((pin) => typeof chip.terminals[pin] === 'string' && chip.terminals[pin].trim()) &&
    unobservedSupplies(missing)
  );
}

// A symbol description belongs to a gate only when both links are unique.
export function observedSymbol(ir, chip) {
  const id = chip.symbol_observation;
  const symbols = ir.observations?.symbols;
  if (typeof id !== 'string' || !id || !Array.isArray(symbols)) return;
  const matches = symbols.filter((s) => s?.id === id);
  if (matches.length === 1 && ir.components.filter((c) => c.symbol_observation === id).length === 1)
    return matches[0];
}

// A sheet-level question is reviewable only when every observed symbol
// has exactly one gate owner and the listed families are fully accounted for.
export function familyGroups(ir) {
  const both = (a) => Array.isArray(a) && a.length === 2 && a.includes('IEC') && a.includes('GB/T');
  const groups = new Map();
  const questions = ir.uncertainties ?? [];
  if (!questions.some((q) => both(q.alternatives))) return groups;
  const sheet = 'interpretation.detected_families';
  const global = questions.filter((q) => q.target === sheet);
  const gates = ir.components.filter((chip) => canReviewAsGate(chip) && observedSymbol(ir, chip));
  const ambiguous = gates.filter((chip) => both(chip.symbol_origin?.candidate_families));
  if (global.length) {
    const families = new Set();
    for (const gate of gates) {
      const list = gate.symbol_origin?.candidate_families;
      if (!both(list) && !(Array.isArray(list) && list.length === 1 && list[0] === 'IEEE'))
        return groups;
      for (const f of list) families.add(f);
      if (questions.some((q) => q.target === gate.symbol_observation)) return groups;
    }
    const detected = ir.interpretation?.detected_families;
    if (
      global.length === 1 &&
      both(global[0].alternatives) &&
      ambiguous.length &&
      gates.length === ir.components.length &&
      ir.observations.symbols.length === gates.length &&
      Array.isArray(detected) &&
      detected.length === families.size &&
      [...families].every((f) => detected.includes(f))
    )
      groups.set(global[0], ambiguous);
    return groups;
  }
  for (const chip of ambiguous) {
    const matches = questions.filter((q) => q.target === chip.symbol_observation);
    if (matches.length === 1 && both(matches[0].alternatives)) groups.set(matches[0], [chip]);
  }
  return groups;
}

export function standaloneGate(component) {
  return (
    LOGIC_GATE_TYPES.includes(canonicalLogicType(component?.type)) &&
    component.package_id === undefined &&
    !component.value &&
    !Object.keys(component.package_units ?? {}).length
  );
}
