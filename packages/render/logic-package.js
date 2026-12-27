import { packageGates, registerPins } from '../logic-devices/sn74hc.js';
import { resolvePower } from '../core/policies.js';
import { text } from './escape.js';

// Rendering knows the physical pin numbers but not the net names chosen
// for the rails. Enforce the supplied port contract separately on export.
export function prepareLogicPackage(component, ir, powerPresentation) {
  const reject = (message) => {
    throw Object.assign(new Error(`${component.id}: ${message}`), { code: 'RENDER_UNSUPPORTED' });
  };
  const { package_units, power_unit_connections, terminals } = component;
  const ground = power_unit_connections?.['7'];
  const power = power_unit_connections?.['14'];
  if (
    !ground ||
    !power ||
    ground === power ||
    !Object.hasOwn(ir.nets, ground) ||
    !Object.hasOwn(ir.nets, power)
  )
    reject('expected connected, distinct pins 7 and 14');
  try {
    if (component.value === 'SN74HC74N') registerPins(component);
    else packageGates(component, { ground, power });
  } catch (error) {
    throw Object.assign(error, { code: 'RENDER_UNSUPPORTED' });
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
    kind: 'logic-package',
    terminals: { ...terminals },
    package_units: structuredClone(package_units),
    power_unit_connections: { ...power_unit_connections },
    power_presentation,
    supply_pins_rendered: supply_pins === 'show' || engineering,
  };
}
