// Only project the electrical fields. Pin roles and drivers are resolved in Lean.
// Each component contributes five consecutive rows. Keep all pin numbers and
// net names, including the terminals of unused units.
export function pinTable(ir, contract, ports) {
  const { module, ground, power, inputs, outputs, unused, outputAliases } = contract;
  const pairs = (obj) => Object.entries(obj ?? {}).flat();
  return [
    [module, ground, power],
    inputs,
    outputs,
    unused,
    Object.keys(ir.nets),
    pairs(outputAliases),
    Object.entries(ports).flatMap(([name, p]) => [name, p.name]),
    ...ir.components.flatMap((chip) => [
      [chip.id, chip.type, chip.device_class, chip.value ?? '', chip.device_kind ?? ''],
      pairs(chip.terminals),
      pairs(chip.power_unit_connections),
      chip.required_supply_pins ?? [],
      Object.entries(chip.package_units ?? {}).flatMap(([unit, pins]) =>
        Object.entries(pins).flatMap(([role, pin]) => [unit + '.' + role, pin]),
      ),
    ]),
  ];
}
