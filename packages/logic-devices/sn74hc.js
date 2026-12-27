// TI PDIP-14 pin tables and revisions are linked in docs/HDL-DEVICES.md.
// The output is pin Y. 02 and 04 have different pinouts from the 00 family.
const quad = {
  A: { A: '1', B: '2', Y: '3' },
  B: { A: '4', B: '5', Y: '6' },
  C: { A: '9', B: '10', Y: '8' },
  D: { A: '12', B: '13', Y: '11' },
};
const nor = {
  A: { A: '2', B: '3', Y: '1' },
  B: { A: '5', B: '6', Y: '4' },
  C: { A: '8', B: '9', Y: '10' },
  D: { A: '11', B: '12', Y: '13' },
};
const hex = {
  A: { A: '1', Y: '2' },
  B: { A: '3', Y: '4' },
  C: { A: '5', Y: '6' },
  D: { A: '9', Y: '8' },
  E: { A: '11', Y: '10' },
  F: { A: '13', Y: '12' },
};
const models = new Map([
  ['SN74HC00N', { op: 'nand', units: quad }],
  ['SN74HC02N', { op: 'nor', units: nor }],
  ['SN74HC04N', { op: 'not', units: hex }],
  ['SN74HC08N', { op: 'and', units: quad }],
  ['SN74HC32N', { op: 'or', units: quad }],
  ['SN74HC86N', { op: 'xor', units: quad }],
]);

export function supportsPackage(value) {
  return models.has(value);
}

export function newPackage(id, op, { ground, power }) {
  const model = [...models].find(([, item]) => item.op === op);
  if (!model) throw new Error(`no digital package for ${op}`);
  const [value, { units }] = model;
  return {
    type: 'logic_basic.' + op,
    value,
    device_kind: 'logic_gate_ic',
    device_class: 'independently_powered_ic',
    terminals: {},
    power_unit_connections: { 7: ground, 14: power },
    required_supply_pins: ['7', '14'],
    package_units: structuredClone(units),
    id,
  };
}

// The editor starts with unconnected pins, including both power pins.
// Derive templates from the same model used to check imported drawings.
export function packageTemplates() {
  return [...models.values()].map(({ op }) => {
    const { id: _id, ...part } = newPackage(null, op, { ground: null, power: null });
    for (const unit of Object.values(part.package_units))
      for (const pin of Object.values(unit)) part.terminals[pin] = null;
    return part;
  });
}

// TI SCLS094F, PDIP-14. These are the physical roles used to draw and
// read pins. The register bank checker uses its own table in registers.js.
const flipFlops = {
  A: { CLR: '1', D: '2', CLK: '3', PRE: '4', Q: '5', QN: '6' },
  B: { CLR: '13', D: '12', CLK: '11', PRE: '10', Q: '9', QN: '8' },
};

export function registerTemplate() {
  return {
    type: 'logic_sequential.d_flip_flop',
    value: 'SN74HC74N',
    device_kind: 'flip_flop',
    device_class: 'independently_powered_ic',
    terminals: Object.fromEntries(
      Object.values(flipFlops).flatMap((u) => Object.values(u).map((pin) => [pin, null])),
    ),
    power_unit_connections: { 7: null, 14: null },
    required_supply_pins: ['7', '14'],
    package_units: structuredClone(flipFlops),
  };
}

const labels = new Map([
  ['7', 'GND'],
  ['14', 'VCC'],
]);
for (const [i, unit] of Object.values(flipFlops).entries())
  for (const [role, pin] of Object.entries(unit))
    labels.set(pin, String(i + 1) + ({ CLR: '/CLR', PRE: '/PRE', QN: '/Q' }[role] ?? role));

export const registerPinLabel = (pin) => labels.get(pin);

export function registerPins(chip) {
  const template = registerTemplate();
  for (const field of ['type', 'value', 'device_kind', 'device_class'])
    if (chip[field] !== template[field])
      throw Error(chip.id + ': expected ' + template.value + ' ' + field);
  if (
    Object.hasOwn(chip, 'power_terminals') ||
    Object.hasOwn(chip, 'model') ||
    !Array.isArray(chip.required_supply_pins) ||
    chip.required_supply_pins.length !== 2 ||
    !['7', '14'].every((pin) => chip.required_supply_pins.includes(pin)) ||
    !exactKeys(chip.package_units, ['A', 'B'])
  )
    throw Error(chip.id + ': invalid register package');
  for (const [key, unit] of Object.entries(flipFlops)) {
    const table = chip.package_units[key];
    if (
      !exactKeys(table, Object.keys(unit)) ||
      Object.entries(unit).some(([role, pin]) => table[role] !== pin)
    )
      throw Error(chip.id + '.' + key + ': invalid pin map');
  }
  for (const table of ['terminals', 'power_unit_connections']) {
    const keys = Object.keys(template[table]);
    if (!exactKeys(chip[table], keys)) throw Error(chip.id + ': incorrect ' + table);
    for (const key of keys)
      if (!chip[table][key]?.trim()) throw Error(chip.id + '.' + key + ': unconnected pin');
  }
  return { ...chip.terminals, ...chip.power_unit_connections };
}

function exactKeys(record, keys) {
  return (
    record &&
    typeof record === 'object' &&
    !Array.isArray(record) &&
    Object.keys(record).length === keys.length &&
    keys.every((k) => Object.hasOwn(record, k))
  );
}

// A schematic may describe a package, but cannot redefine a pin's role.
export function packageGates(chip, contract) {
  const { id, value, terminals, package_units, required_supply_pins, power_unit_connections } =
    chip;
  const model = models.get(value);
  if (
    !model ||
    chip.type !== 'logic_basic.' + model.op ||
    chip.device_kind !== 'logic_gate_ic' ||
    chip.device_class !== 'independently_powered_ic' ||
    Object.keys(chip.model ?? {}).length ||
    Object.keys(chip.power_terminals ?? {}).length
  )
    throw new Error(`${id}: unsupported digital device ${value} (${chip.type})`);

  if (
    !exactKeys(power_unit_connections, ['7', '14']) ||
    !Array.isArray(required_supply_pins) ||
    required_supply_pins.length !== 2 ||
    !['7', '14'].every((pin) => required_supply_pins.includes(pin))
  )
    throw new Error(`${id}: expected shared supply pins 7 and 14`);
  for (const [pin, net] of [
    ['7', contract.ground],
    ['14', contract.power],
  ])
    if (power_unit_connections[pin] !== net) throw new Error(`${id}.${pin}: expected ${net}`);

  if (!exactKeys(package_units, Object.keys(model.units)))
    throw new Error(`${id}: invalid ${value} package units`);
  if (!exactKeys(terminals, Object.values(model.units).flatMap(Object.values)))
    throw new Error(`${id}: expected all 12 signal pins for ${value}`);

  return Object.entries(model.units).map(([unit, pins]) => {
    const table = package_units[unit];
    if (
      !exactKeys(table, Object.keys(pins)) ||
      Object.entries(pins).some(([role, pin]) => table[role] !== pin)
    )
      throw new Error(`${id}.${unit}: invalid ${value} pin map`);
    for (const pin of Object.values(pins))
      if (!terminals[pin]?.trim()) throw new Error(`${id}.${pin}: unconnected pin`);
    const inputs = pins.B ? [pins.A, pins.B] : [pins.A];
    return {
      id: id + '.' + unit,
      op: model.op,
      inputs,
      origin: {
        component: id,
        unit,
        device: value,
        pins: { ...pins },
        inputNets: inputs.map((pin) => terminals[pin]),
        net: terminals[pins.Y],
      },
    };
  });
}
