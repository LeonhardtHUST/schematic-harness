import { checkLm393Pins } from '../core/component-pins.js';
import { resolvePower } from '../core/policies.js';
import { text } from './escape.js';

export function prepareLm393(component, ir, powerPresentation) {
  const reject = (message) => {
    throw Object.assign(new Error(`${component.id}: ${message}`), { code: 'RENDER_UNSUPPORTED' });
  };
  const { package_units, terminals, power_terminals } = component;
  if (
    component.device_class !== 'independently_powered_ic' ||
    component.device_kind !== 'oc_comparator' ||
    Object.keys(component.model ?? {}).length
  )
    reject('unsupported LM393P power or model configuration');
  checkLm393Pins(component, ir.nets, reject);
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
