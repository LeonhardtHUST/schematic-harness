import { hasOpenQuestions } from '../core/crossing-targets.js';
import { colorDrawing, colorSvg } from '../core/diagram-colors.js';
import { prepare, drawing, snapshot, scene } from '../client/editor/canvas.js';
import { canvasPython } from './canvas-python.js';
import { canvasTex } from './canvas-tex.js';
import {
  resolvePreset,
  resolvePower,
  crossingGlyph,
  validateIRLifecycle,
  topologyFingerprint,
} from '../core/index.js';
import { requireRecord, has } from '../core/data.js';
import { canonicalLogicType, LOGIC_GATE_TYPES } from '../core/logic-styles.js';
import { text, xml } from './escape.js';
import { assertRenderVerification } from './verification.js';
import { prepareLogicPackage } from './logic-package.js';
import { supportsPackage } from '../logic-devices/sn74hc.js';
import { prepareLm393 } from './lm393.js';
import { prepareAds8681w, ads8681wVisibleDomains } from './ads8681w.js';
import { prepareLogicGate, logicInstanceOverrides } from './logic-gate.js';
import { planPullupOmissions } from './pullup-presentation.js';
import { symbolReference } from './symbol-reference.js';
import { auditRecordIds } from './audit-records.js';

const SUPPORTED = new Map([
  ['passive.resistor', 'R'],
  ['passive.capacitor', 'C'],
  ['passive.inductor', 'L'],
  ['energy.dc_voltage_source', 'V'],
  ['energy.dc_current_source', 'I'],
]);
// Exact type/class pairs observed in image-derived IR. These are presentation
// aliases only, not proof of a device model or canonical IR classification.
const PREVIEW_CLASS_ALIASES = new Map([
  ['passive.resistor', 'resistor'],
  ['passive.inductor', 'inductor'],
  ['passive.capacitor', 'non_polarized_capacitor'],
  ['energy.dc_voltage_source', 'ideal_dc_voltage_source'],
]);
const WARNING =
  'Limited candidate symbols only; glyph-level standards audit required. No IEEE/IEC/GB/T certification is claimed.';
const COLORS = { line: '#253447', muted: '#526174', accent: '#b45309' };
function unsupported(message) {
  const error = new Error(message);
  error.code = 'RENDER_UNSUPPORTED';
  return error;
}
function label(x, y, value, extra = '') {
  return `<text x="${x}" y="${y}" ${extra}>${xml(value)}</text>`;
}
const OPAMP_SIGNAL_PINS = ['IN_PLUS', 'IN_MINUS', 'OUT'];
const OPAMP_POWER_PINS = ['V_PLUS', 'V_MINUS'];

function crossingLegend(
  { cross, title, wires },
  index,
  preset,
  compatibility,
  items,
  left,
  top,
  x,
) {
  const markY = index * 84;
  function stroke(points) {
    items.push({
      kind: 'path',
      stroke: COLORS.line,
      fill: 'none',
      width: 2,
      points: points.map(([u, v]) => [left + u, top + v]),
    });
  }
  function line(x1, y1, x2, y2) {
    stroke([
      [x1, y1],
      [x2, y2],
    ]);
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" />`;
  }
  // Use the same quadratic centerline as the SVG bridge. Mechanical
  // backends accept polylines and sample the arch at 20 equal intervals.
  function bridge() {
    const arc = Array.from({ length: 21 }, (_, i) => {
      const t = i / 20;
      return [x + 40 * t * (1 - t), markY - 10 + i];
    });
    stroke([[x, markY - 30], ...arc, [x, markY + 30]]);
    return `<path d="M${x} ${markY - 30} V${markY - 10} Q${x + 20} ${markY} ${x} ${markY + 10} V${markY + 30}"/>`;
  }
  // The observed geometry decides how many arms leave the junction: a T touch is
  // one conductor ending on another, while an X crossing is two through conductors.
  // This is a fixed-side legend, not a reconstruction of the source wire direction.
  const geometry = cross.geometry ?? 'X';
  const depictArms = geometry === 'T' || geometry === 'X';
  const unresolved = cross.resolution === 'ambiguous';
  const glyph =
    unresolved || !depictArms
      ? null
      : crossingGlyph(preset, cross.resolution === 'connected', {
          geometry,
          historical_override: compatibility === 'standard' ? null : compatibility,
        });
  // Explicit other/collinear observations cannot be represented as X or T.
  let drawing = '';
  if (depictArms) {
    drawing = line(x - 45, markY, x + 45, markY);
    // A disconnected T already fails closed in crossingGlyph.
    drawing +=
      geometry === 'T'
        ? line(x, markY, x, markY + 30)
        : glyph?.glyph === 'jump_bridge'
          ? bridge()
          : line(x, markY - 30, x, markY + 30);
  }
  if (glyph?.glyph === 'junction_dot') {
    items.push({
      kind: 'circle',
      x: left + x,
      y: top + markY,
      r: 5,
      fill: COLORS.line,
      stroke: COLORS.line,
      width: 2,
    });
    drawing += `<circle cx="${x}" cy="${markY}" r="5" fill="${COLORS.line}"/>`;
  }
  if (unresolved)
    drawing +=
      `<circle cx="${x}" cy="${markY}" r="15" fill="white" stroke="${COLORS.accent}" stroke-dasharray="3 3"/>` +
      label(
        x,
        markY + 6,
        '?',
        'text-anchor="middle" fill="#b45309" stroke="none" font-weight="700"',
      );
  const description = depictArms
    ? (glyph?.glyph ?? 'UNRESOLVED')
    : `${unresolved ? 'UNRESOLVED' : 'GEOMETRY NOT DEPICTED'}: ${geometry}`;
  // The parent disables fill for the bridge. Give each caption its own
  // ink and emit the same text and anchor for the two mechanical backends.
  function caption(cx, dy, value) {
    items.push({
      kind: 'text',
      text: value,
      x: left + cx,
      y: top + markY + dy,
      size: 12,
      angle: 0,
      fill: COLORS.muted,
    });
    return label(
      cx,
      markY + dy,
      value,
      `text-anchor="middle" dominant-baseline="central" stroke="none" fill="${COLORS.muted}" font-size="12"`,
    );
  }
  const center = (x - 50) / 2;
  return `<g aria-label="${xml(title)}">${drawing}${caption(center, -10, title)}${caption(center, 10, wires)}${caption(x + 190, 0, description)}</g>`;
}
function referenceGroundLegend(rows, nets, warnings, omitted) {
  const references = Object.keys(nets).filter((net) => nets[net].spice_ground === true);
  if (references.length > 1) {
    warnings.push('Multiple explicit reference grounds; no SPICE node 0 legend was generated.');
    return null;
  }
  const [net] = references;
  if (net === undefined) return null;
  const visible = rows.some((row) => {
    const { ground_references, supply_pins } = row.power_presentation.display;
    if (ground_references !== 'show' || omitted.has(row.component.id)) return false;
    if (row.kind === 'ads8681w')
      return ads8681wVisibleDomains(row).some(([, pins]) =>
        pins.some((pin) => (row.terminals[pin] ?? row.power_terminals[pin]) === net),
      );
    // A separate package power unit can be drawn even when gate supply pins
    // are hidden. A presentation request alone does not describe visibility.
    const supplyVisible = row.supply_pins_rendered ?? supply_pins === 'show';
    return (
      Object.values(row.terminals).includes(net) ||
      (supplyVisible &&
        Object.values(row.power_unit_connections ?? row.power_terminals ?? {}).includes(net))
    );
  });
  if (!visible) return null;
  // Validate the complete legend before SVG can shorten it. Its text names
  // an electrical net, unlike the deliberately clipped warning summary.
  try {
    return text(`Reference ground (SPICE node 0): ${net}`);
  } catch (error) {
    throw unsupported(`SPICE node 0 legend: ${error.message}`);
  }
}

// Legends describe evidence and presentation decisions. They never supply wires.
function supplement(view, rows, omitted, legend, analysis, preset, compatibility, uncertain) {
  const notes = [];
  if (uncertain) notes.push(['UNRESOLVED CONNECTIVITY']);
  for (const row of rows) {
    const id = row.component.id;
    if (row.kind === 'ads8681w' && row.power_presentation.display.power_domain_labels === 'show') {
      for (const [domain, pins] of ads8681wVisibleDomains(row)) {
        if (pins.length)
          notes.push([
            id + ' ' + domain + ': ' + pins.join(', '),
            `data-adc-domain-label="${domain}"`,
          ]);
      }
    }
    if (row.kind === 'terminal-observation')
      notes.push(['Terminal candidate — identity unconfirmed']);
    if (row.power_presentation.display.hidden_power_annotation !== 'hide') {
      if (row.supply_pins_rendered === false)
        notes.push(['Supply pins hidden (connections retained in IR): ' + id]);
      if (row.reference_voltage_pins_rendered === false)
        notes.push(['Reference input/output hidden: ' + id]);
    }
  }
  for (const b of omitted.values())
    notes.push([
      `External pull-up hidden (retained in IR): ${b.resistor_id} ${b.output_net} / ${b.rail_net}`,
      `data-omitted-pullup="${xml(b.resistor_id)}"`,
    ]);
  if (legend) notes.push([legend, `data-reference-ground="${xml(legend)}"`]);
  let markX = 350;
  const crosses = analysis.crossings.map((cross) => {
    const title = text(`${cross.id}: ${cross.resolution}`);
    const wires = text(`${cross.wire_a} / ${cross.wire_b}`);
    for (const s of [title, wires]) {
      const cells = s.replace(/[\u2e80-\uffff]/gu, 'xx').length;
      markX = Math.max(markX, 100 + 8 * cells);
    }
    return { cross, title, wires };
  });
  if (!notes.length && !crosses.length) return;
  const left = view.blocked.reduce((v, r) => Math.min(v, r.left), Infinity) - 32;
  const y = view.blocked.reduce((v, r) => Math.max(v, r.bottom), -Infinity) + 30;
  view.extraHeight = notes.length * 22 + crosses.length * 84;
  const width = Math.max(
    crosses.length ? markX + 410 : 0,
    ...notes.map(([s]) => s.length * 8 + 48),
  );
  view.blocked.push({ left: left + 32, right: left + width - 32, top: y - 30, bottom: y - 30 });
  const add = (s, attrs, dy) => {
    view.items.push({
      kind: 'text',
      text: s,
      x: left + 24 + s.length * 3.6,
      y: y + dy,
      size: 12,
      angle: 0,
      fill: '#526174',
    });
    view.html += `<g ${attrs ?? ''}>${label(left + 24, y + dy + 4, s, 'font-size="12" fill="#526174"')}</g>`;
  };
  notes.forEach(([s, attrs], i) => add(s, attrs, i * 22));
  if (crosses.length) {
    const offset = notes.length * 22 + 24;
    const groups = crosses.map((c, i) =>
      crossingLegend(c, i, preset, compatibility, view.items, left, y + offset, markX),
    );
    view.html += `<g transform="translate(${left} ${y + offset})" fill="none" stroke="#253447" stroke-width="2">${groups.join('')}</g>`;
  }
}
// Keep the reviewed scene available to the mechanical readback checks.
export function renderCanvas(ir, options = {}) {
  requireRecord(options, 'render options');
  const irRequest =
    ir.render_request && typeof ir.render_request === 'object' && !Array.isArray(ir.render_request)
      ? ir.render_request
      : {};
  const {
    preset = irRequest.preset ?? 'default',
    backend: requested = irRequest.backend ?? 'svg',
    powerPresentation = {},
    component_overrides = {},
    category_overrides = {},
    symbol_instance_overrides,
  } = options;
  const backend = requested === 'auto' ? 'svg' : requested;
  if (!['svg', 'circuitikz', 'schemdraw'].includes(backend))
    throw unsupported(`unsupported render backend: ${backend}`);
  const analysis = validateIRLifecycle(ir);
  if (!ir.components.length) throw new Error('unsupported empty circuit');
  if (ir.components.length > 100 || analysis.crossings.length > 100)
    throw unsupported('unsupported render size: maximum 100 components and crossings');
  const profile = assertRenderVerification(ir, preset);
  const instanceStyles =
    symbol_instance_overrides === undefined
      ? null
      : logicInstanceOverrides(ir.components, symbol_instance_overrides);
  const compatibility = ir.render_request?.crossing_compatibility ?? 'standard';
  // Enforce strict/legacy policy even when this particular layout has no crossing.
  if (compatibility !== 'standard')
    crossingGlyph(preset, true, { historical_override: compatibility });
  const uncertain =
    analysis.topology.ambiguous_crossings.length ||
    (['author-confirmed', 'verified'].includes(ir.read_status)
      ? hasOpenQuestions(ir)
      : ir.uncertainties?.length) ||
    ir.components.some((c) => c.pins_unobserved?.length);
  if (uncertain && backend !== 'svg')
    throw unsupported('unresolved crossings or uncertainties block render source export');
  requireRecord(powerPresentation, 'power presentation');
  const layout = options.layout === undefined ? {} : options.layout;
  requireRecord(layout, 'canvas layout');
  if (
    ['parts', 'wires', 'junctions'].some(
      (key) => layout[key] !== undefined && !Array.isArray(layout[key]),
    ) ||
    layout.parts?.length > 100 ||
    layout.wires?.length > 2048 ||
    layout.junctions?.length > 2048 ||
    layout.wires?.some((w) => !w || w.bends?.length > 256)
  )
    throw unsupported('Canvas routing limits exceeded');
  const warnings = [WARNING];
  // Category overrides can apply to other components in a mixed drawing.
  // A type override, in contrast, explicitly requests a variant for this row.
  const rejectGenericTypeOverride = (component) => {
    if (has(component_overrides, component.type))
      throw unsupported(`${component.id}: generic symbol does not support a type override`);
  };
  const rows = ir.components.map((component) => {
    const packagePreview =
      (component.type.startsWith('logic_basic.') && supportsPackage(component.value)) ||
      (component.type === 'logic_sequential.d_flip_flop' && component.value === 'SN74HC74N')
        ? prepareLogicPackage
        : component.type === 'analog.comparator' && component.value === 'LM393P'
          ? prepareLm393
          : component.type === 'mixed_signal.adc' && component.value === 'ADS8681W'
            ? prepareAds8681w
            : null;
    if (packagePreview) {
      rejectGenericTypeOverride(component);
      return {
        ...packagePreview(component, ir, powerPresentation),
        origin: {
          element: component.type,
          system: null,
          standard: null,
          style: 'generic-unregistered',
          audit: 'not-registered',
          compliance: profile.compliance,
          claim_strict_compliance: false,
          requires_standards_audit: true,
        },
      };
    }
    if (Object.keys(component.package_units ?? {}).length)
      throw unsupported(`${component.id}: unexpected package units for a standalone symbol`);
    const logicAlias = canonicalLogicType(component.type);
    if (LOGIC_GATE_TYPES.includes(logicAlias)) {
      if (
        backend !== 'svg' &&
        !['verified', 'author-confirmed', 'born-digital'].includes(ir.read_status)
      )
        throw unsupported(
          'conceptual logic source export requires confirmed or born-digital connectivity',
        );
      const instanceStyle = instanceStyles?.get(component.id);
      const origin = resolvePreset(preset, {
        element: logicAlias,
        component_overrides: instanceStyle
          ? { ...component_overrides, [logicAlias]: instanceStyle }
          : component_overrides,
        category_overrides,
      });
      // The Reader may emit the short logic.* alias; normalize only the
      // preview row. The input IR retains its observed type.
      return {
        ...prepareLogicGate(
          logicAlias === component.type ? component : { ...component, type: logicAlias },
          ir,
          origin,
          powerPresentation,
        ),
        ...(instanceStyle ? { symbol_override_scope: 'instance' } : {}),
      };
    }
    const opamp = component.type === 'analog.opamp';
    const switchPreview = component.type === 'switch_control.spst';
    const terminalPreview =
      backend === 'svg' &&
      ['draft', 'provisional'].includes(ir.read_status) &&
      component.type === 'connector.terminal';
    if (
      terminalPreview &&
      (component.pins_unobserved?.length ||
        component.required_supply_pins?.length ||
        component.power_terminals !== undefined ||
        component.power_unit_connections !== undefined ||
        component.package_id !== undefined ||
        component.spice_value !== undefined ||
        component.model !== undefined)
    )
      throw unsupported(
        `${component.id}: terminal preview requires one observed pin without package power or a device model`,
      );
    if (
      switchPreview &&
      (!['open', 'closed'].includes(component.state) ||
        (component.device_class !== undefined && component.device_class !== 'switch') ||
        component.pins_unobserved?.length ||
        component.required_supply_pins?.length ||
        component.power_terminals !== undefined ||
        component.power_unit_connections !== undefined ||
        component.package_id !== undefined ||
        component.spice_value !== undefined ||
        component.model !== undefined)
    ) {
      throw unsupported(
        `${component.id}: switch preview requires an explicit open/closed state and two observed terminals without package power or a device model`,
      );
    }
    if (!opamp && !switchPreview && !terminalPreview && !SUPPORTED.has(component.type))
      throw unsupported(
        `unsupported render component/model: ${component.id} type=${component.type}`,
      );
    const hasConnectedPins = (table, pins) =>
      table &&
      Object.keys(table).length === pins.length &&
      pins.every((pin) => has(table, pin) && typeof table[pin] === 'string' && table[pin].trim());
    // Reader may transcribe literal polarity keys. Change only where they are
    // drawn, not the terminal IDs in the report, IR, or any export contract.
    const polarityPins = ['+', '-'];
    const svgPins =
      component.type === 'energy.dc_voltage_source' &&
      hasConnectedPins(component.terminals, polarityPins)
        ? polarityPins
        : null;
    const signalPins =
      svgPins ?? (opamp ? OPAMP_SIGNAL_PINS : terminalPreview ? ['1'] : ['1', '2']);
    if (!hasConnectedPins(component.terminals, signalPins))
      throw unsupported(
        `${component.id}: renderer requires exactly connected terminals ${signalPins.join(', ')}`,
      );
    if (opamp && !hasConnectedPins(component.power_terminals, OPAMP_POWER_PINS))
      throw unsupported(
        `${component.id}: renderer requires exactly connected supply terminals V_PLUS, V_MINUS`,
      );
    if (
      (!opamp && Object.keys(component.power_terminals ?? {}).length) ||
      Object.keys(component.power_unit_connections ?? {}).length ||
      Object.keys(component.model ?? {}).length
    )
      throw unsupported(`${component.id}: unsupported renderer power terminals or model`);
    const requiredSupplyPins = component.required_supply_pins ?? [];
    if (
      opamp &&
      ((component.device_class !== undefined &&
        component.device_class !== 'independently_powered_ic') ||
        !Array.isArray(requiredSupplyPins) ||
        requiredSupplyPins.some((pin) => !OPAMP_POWER_PINS.includes(pin)))
    )
      throw unsupported(`${component.id}: unsupported op amp supply configuration`);
    text(component.id);
    for (const net of Object.values(component.terminals)) text(net);
    if (opamp) for (const net of Object.values(component.power_terminals)) text(net);
    const generic =
      opamp || switchPreview || terminalPreview || component.type === 'energy.dc_current_source';
    if (generic) rejectGenericTypeOverride(component);
    const origin = generic
      ? {
          element: component.type,
          system: null,
          standard: null,
          style: 'generic-unregistered',
          audit: 'not-registered',
          compliance: profile.compliance,
          claim_strict_compliance: false,
          requires_standards_audit: true,
        }
      : resolvePreset(preset, {
          element: component.type,
          component_overrides,
          category_overrides,
        });
    // The three backends choose these passive shapes by family, not by
    // arbitrary style metadata. Never return a different drawing from the
    // one the report says was requested.
    if (component.type.startsWith('passive.') && origin.style !== 'default') {
      const compatibleStyle =
        component.type === 'passive.resistor'
          ? origin.system === 'IEEE'
            ? 'zigzag'
            : 'rectangular'
          : null;
      if (origin.style !== compatibleStyle)
        throw unsupported(`${component.id}: unsupported passive symbol style for ${origin.system}`);
    }
    if (component.type === 'energy.dc_voltage_source' && origin.style !== 'default')
      throw unsupported(
        `${component.id}: unsupported voltage-source symbol style for ${origin.system}`,
      );
    const previewClassAlias =
      backend === 'svg' &&
      ['draft', 'provisional'].includes(ir.read_status) &&
      PREVIEW_CLASS_ALIASES.get(component.type) === component.device_class;
    const power_presentation = resolvePower({
      ...powerPresentation,
      device_class:
        (previewClassAlias || switchPreview ? undefined : component.device_class) ??
        (opamp
          ? 'independently_powered_ic'
          : component.type.startsWith('passive.')
            ? 'passive'
            : 'supply_isolation_special'),
      device_kind: component.device_kind ?? (opamp ? 'opamp' : null),
    });
    if (
      opamp &&
      power_presentation.diagram_context === 'engineering_schematic' &&
      power_presentation.display.supply_pins === 'hide'
    )
      throw unsupported(
        `${component.id}: cannot hide supply pins in an engineering schematic without a separate power unit`,
      );
    return {
      component,
      terminals: { ...component.terminals },
      ...(svgPins ? { svgPins } : {}),
      ...(opamp ? { power_terminals: { ...component.power_terminals } } : {}),
      kind: opamp
        ? 'opamp'
        : switchPreview
          ? 'switch'
          : terminalPreview
            ? 'terminal-observation'
            : SUPPORTED.get(component.type),
      ...(switchPreview ? { switch_state: component.state } : {}),
      origin,
      power_presentation,
      value: text(component.value ?? component.spice_value ?? ''),
    };
  });
  for (const row of rows) {
    const display = row.power_presentation.display;
    if (row.kind === 'opamp') row.supply_pins_rendered = display.supply_pins === 'show';
    if (!powerPresentation.user_settings && !powerPresentation.instance_overrides) {
      if (row.supply_pins_rendered !== undefined) row.supply_pins_rendered = true;
      if (row.reference_voltage_pins_rendered !== undefined)
        row.reference_voltage_pins_rendered = true;
    }
  }
  const omitted = planPullupOmissions(rows, { readStatus: ir.read_status, uncertain });
  if (rows.some((row) => row.kind === 'logic-gate' && row.origin.system === 'IEC'))
    warnings.push(
      'IEC 60617 logic gate symbols were checked against the June 2025 snapshot. The 2026 edition remains unverified.',
    );
  for (const row of rows) {
    if (row.kind === 'logic-gate')
      warnings.push(
        `${row.component.id}: conceptual ${row.component.type === 'logic_basic.not' ? 'single-input' : 'two-input'} logic gate candidate only; no package, power, timing, or full-device validation.`,
      );
    if (row.kind === 'ads8681w')
      warnings.push(
        `${row.component.id}: candidate ADS8681W numbered-pin domain preview; exposed thermal pad EP is not modeled. No standards, voltage, reference-mode, layout, or application-design validation. Other power presentation controls are policy metadata, not implemented geometry.`,
        ...row.adc_warnings,
      );
    if (row.kind === 'lm393')
      warnings.push(
        `${row.component.id}: candidate LM393P preview; external resistors are retained in the IR. No standards or electrical ratings claim.`,
      );
    if (row.kind === 'logic-package')
      warnings.push(
        `${row.component.id}: candidate ${row.component.type.split('.')[1].toUpperCase()} preview with one shared power pair; no standards compliance claim.`,
      );
    if (row.kind === 'opamp')
      warnings.push(
        `${row.component.id}: generic op amp preview; no standards mapping or compliance claim.`,
      );
    if (row.kind === 'switch')
      warnings.push(
        `${row.component.id}: generic SPST candidate depicts only the stated ${row.switch_state} position. No switching behavior, mechanical linkage, or standards mapping is verified; terminal-net assignments are unchanged.`,
      );
    if (row.kind === 'terminal-observation')
      warnings.push(
        `${row.component.id}: single observed terminal as a placeholder. Its device identity and conductivity are not verified.`,
      );
  }
  if (uncertain)
    warnings.push(
      'UNRESOLVED connectivity or observations: this is a provisional semantic view, not a verified electrical netlist.',
    );
  if (!['verified', 'author-confirmed', 'born-digital'].includes(ir.read_status))
    warnings.push(
      `Connectivity status is ${ir.read_status}; verify source evidence before engineering use.`,
    );
  for (const row of rows) warnings.push(...row.power_presentation.warnings);
  // One computation for every backend: the SVG preview also marks SPICE node 0.
  const referenceLegend = referenceGroundLegend(rows, ir.nets, warnings, omitted);
  const report = {
    limited: true,
    preset,
    backend,
    compliance: profile.compliance,
    claim_strict_compliance: false,
    requires_standards_audit: true,
    electrical_netlist_unchanged: true,
    topology_fingerprint: topologyFingerprint(ir),
    topology_fingerprint_scope: 'labelled-IR-not-render-roundtrip-or-net-renaming-isomorphism',
    source_execution: 'not-executed',
    layout: 'editor-canvas',
    reference_ground: referenceLegend,
    read_status: ir.read_status,
    unresolved_crossings: [...analysis.topology.ambiguous_crossings],
    components: rows.map((row) => ({
      id: row.component.id,
      type: row.component.type,
      terminals: row.terminals,
      ...(row.kind === 'logic-gate' ? { logic_shape: row.logic_shape } : {}),
      ...(row.kind === 'logic-gate' && row.component.pins_unobserved?.length
        ? { pins_unobserved: [...row.component.pins_unobserved] }
        : {}),
      ...(row.symbol_override_scope ? { symbol_override_scope: row.symbol_override_scope } : {}),
      ...(row.kind === 'switch' ? { switch_state: row.switch_state } : {}),
      ...(row.power_terminals ? { power_terminals: row.power_terminals } : {}),
      ...(row.kind === 'ads8681w'
        ? {
            terminal_roles: row.terminal_roles,
            supply_pins_rendered: row.supply_pins_rendered,
            reference_voltage_pins_rendered: row.reference_voltage_pins_rendered,
          }
        : {}),
      ...(row.package_units
        ? {
            package_units: row.package_units,
            supply_pins_rendered: row.supply_pins_rendered,
          }
        : {}),
      ...(row.power_unit_connections ? { power_unit_connections: row.power_unit_connections } : {}),
      symbol_origin: row.origin,
      ...(!omitted.has(row.component.id) ? { symbol_reference: symbolReference(row) } : {}),
      ...(auditRecordIds(row.component.type)
        ? { audit_records: auditRecordIds(row.component.type) }
        : {}),
      power_presentation: row.power_presentation,
    })),
    crossings: analysis.crossings.map((cross) => ({
      id: cross.id,
      resolution: cross.resolution,
      // Consumers must be able to tell that an observed geometry was not drawn,
      // and whether a decision rests on direct marks, a hint, or human review.
      ...(cross.geometry === undefined ? {} : { geometry: cross.geometry }),
      ...(cross.evidence_strength === undefined
        ? {}
        : { evidence_strength: cross.evidence_strength }),
      ...(cross.dot === undefined ? {} : { dot: cross.dot }),
      ...(cross.bridge === undefined ? {} : { bridge: cross.bridge }),
      ...(cross.user_confirmation ? { user_confirmed: true } : {}),
    })),
    ...(omitted.size ? { omitted_pullups: [...omitted.values()] } : {}),
  };
  const visible = omitted.size
    ? { ...ir, components: ir.components.filter((c) => !omitted.has(c.id)) }
    : ir;
  const project = prepare({ ir: visible, layout });
  const view = scene(project, undefined, new Map(rows.map((r) => [r.component.id, r])));
  supplement(
    view,
    rows,
    omitted,
    powerPresentation.user_settings?.ground_references === 'show' ? referenceLegend : null,
    analysis,
    preset,
    compatibility,
    uncertain,
  );
  const svg = colorSvg(snapshot(project, view), options.colorScheme);
  const geometry =
    backend === 'svg' ? null : colorDrawing(drawing(project, view), options.colorScheme);
  return { svg, geometry, backend, report, warnings };
}

export function renderSchematic(ir, options = {}) {
  const { svg, geometry, backend, report, warnings } = renderCanvas(ir, options);
  if (backend === 'svg') return { svg, format: 'svg', report, warnings };
  const tex = backend === 'circuitikz';
  return {
    svg,
    source: tex ? canvasTex(geometry) : canvasPython(geometry),
    format: tex ? 'tex' : 'py',
    report,
    warnings,
  };
}
