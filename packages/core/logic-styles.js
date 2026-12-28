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

export function standaloneGate(component) {
  return (
    LOGIC_GATE_TYPES.includes(canonicalLogicType(component?.type)) &&
    component.package_id === undefined &&
    !component.value &&
    !Object.keys(component.package_units ?? {}).length
  );
}
