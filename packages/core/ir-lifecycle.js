import { createHash } from 'node:crypto';
import { packageGates, registerPins, supportsPackage } from '../logic-devices/sn74hc.js';
import { checkAds8681wPins, checkGenericPins, checkLm393Pins } from './component-pins.js';
import {
  CROSSING_ONLY_FIELDS,
  crossingTargetOwners,
  hasSymbolTargetConflict,
  isOpenCrossingQuestion,
} from './crossing-targets.js';
import { assertSafeData, requireRecord } from './data.js';
import {
  canReviewAsGate,
  canonicalLogicType,
  familyGroups,
  LOGIC_GATE_TYPES,
  needsGateReview,
  standaloneGate,
} from './logic-styles.js';
import { analyzeIR } from './topology.js';

export const IR_VERSION = 'schematic-ir/1.0';
export class IRLifecycleError extends Error {
  constructor(code, message, details = []) {
    super(message);
    this.name = 'IRLifecycleError';
    this.code = code;
    this.details = details;
  }
}
function fail(code, message, details) {
  throw new IRLifecycleError(code, message, details);
}
export function inspectIRVersion(ir) {
  requireRecord(ir, 'IR');
  if (ir.ir_version !== IR_VERSION)
    fail('IR_VERSION_UNSUPPORTED', `Unsupported IR version: ${String(ir.ir_version)}`);
  return IR_VERSION;
}
export function validateIRLifecycle(ir) {
  inspectIRVersion(ir);
  // A review record belongs to an observation. An uncertainty repeating a
  // crossing's fields is rejected before any consumer could merge them.
  for (const uncertainty of Array.isArray(ir.uncertainties) ? ir.uncertainties : []) {
    if (CROSSING_ONLY_FIELDS.some((field) => Object.hasOwn(uncertainty, field)))
      fail('IR_INVALID', 'Uncertainty entries must not repeat crossing observation fields');
  }
  const report = analyzeIR(ir);
  if (!report.valid) fail('IR_INVALID', 'IR schema or topology check failed', report.errors);
  const ambiguous = report.topology.ambiguous_crossings;
  if (ambiguous.length || (report.crossings.length && ir.uncertainties?.length)) {
    const owners = crossingTargetOwners(ir.observations.crossings.map(({ id }) => id));
    if (hasSymbolTargetConflict(ir, owners))
      fail('IR_INVALID', 'Symbol and crossing questions must have distinct targets');
    const open = new Set();
    for (const { target, resolution_status } of ir.uncertainties ?? []) {
      const owner = owners.get(target);
      if (owner && isOpenCrossingQuestion(resolution_status)) open.add(owner);
    }
    for (const id of ambiguous) {
      if (!open.has(id))
        fail('IR_UNCERTAINTY_MISSING', `Ambiguous crossing ${id} requires a linked uncertainty`);
    }
  }
  if (ir.read_status === 'author-confirmed' && ir.provenance?.reader) checkReviewedTerminals(ir);
  return report;
}
function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === 'object')
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, sortKeys(value[key])]),
    );
  return value;
}
function canonical(value) {
  assertSafeData(value);
  return JSON.stringify(sortKeys(value));
}
function digest(value) {
  return createHash('sha256').update(canonical(value)).digest('hex');
}
/** Canonical digest of any JSON-safe record, for provenance of written reviews. */
export function digestRecord(value) {
  return digest(value);
}
export function canonicalIR(ir) {
  validateIRLifecycle(ir);
  return canonical(ir);
}
export function hashIR(ir) {
  return createHash('sha256').update(canonicalIR(ir)).digest('hex');
}
function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
export function migrateIR(ir, { targetVersion = IR_VERSION } = {}) {
  const fromVersion = inspectIRVersion(ir);
  if (targetVersion !== IR_VERSION)
    fail('IR_VERSION_UNSUPPORTED', `Unsupported target IR version: ${String(targetVersion)}`);
  validateIRLifecycle(ir);
  // No historic version has a specified migration. Identity is explicit and lossless.
  return freeze({
    ir: structuredClone(ir),
    fromVersion,
    toVersion: targetVersion,
    migrated: false,
  });
}
function ordered(items) {
  return items.map(sortKeys).sort((a, b) => {
    const left = canonical(a),
      right = canonical(b);
    return left < right ? -1 : left > right ? 1 : 0;
  });
}
export function topologyFingerprint(ir) {
  const analysis = validateIRLifecycle(ir);
  const components = ir.components.map((component) => {
    const electrical = { ...component };
    for (const key of [
      'layout',
      'position',
      'rotation',
      'symbol_origin',
      'symbol_observation',
      'visible',
      'annotations',
    ])
      delete electrical[key];
    if (electrical.pins_unobserved)
      electrical.pins_unobserved = [...electrical.pins_unobserved].sort();
    return electrical;
  });
  const nets = Object.fromEntries(
    Object.entries(ir.nets).map(([id, meta]) => {
      const electrical = { ...meta };
      for (const key of ['confidence', 'origin', 'layout', 'position', 'visible', 'annotations'])
        delete electrical[key];
      if (Array.isArray(electrical.members)) electrical.members = ordered(electrical.members);
      if (Array.isArray(electrical.labels)) electrical.labels = ordered(electrical.labels);
      return [id, electrical];
    }),
  );
  return digest({
    components: ordered(components),
    nets,
    wires: ordered(
      ir.observations.wires.map((wire) => ({
        id: wire.id,
        pins: [...(wire.pins ?? [])].sort(),
        net_labels: [...(wire.net_labels ?? [])].sort(),
        label_scope: wire.label_scope ?? 'sheet',
      })),
    ),
    crossings: ordered(
      analysis.crossings.map((cross) => ({
        id: cross.id,
        wires: [cross.wire_a, cross.wire_b].sort(),
        resolution: cross.resolution,
      })),
    ),
  });
}
export function createIRRevision(ir) {
  const migrated = migrateIR(ir);
  return freeze({ ir: migrated.ir, revision: 0, hash: hashIR(ir), history: [] });
}
const REQUEST_FIELDS = ['preset', 'backend', 'crossing_compatibility'];
const PRESETS = [
  'default',
  'gbt-strict',
  'iec-standard',
  'ieee-classic',
  'custom',
  'legacy-textbook',
];
export function applyCrossingConfirmation(state, request) {
  requireRecord(request, 'crossing confirmation');
  validateIRRevision(state);
  if (request.expectedRevision !== state.revision || request.expectedHash !== state.hash)
    fail('IR_REVISION_CONFLICT', 'Revision or hash changed; reload before editing');
  if (typeof request.crossingId !== 'string' || !request.crossingId.trim())
    fail('IR_PATCH_INVALID', 'crossingId must be a non-empty string');
  if (!['connected', 'disconnected'].includes(request.resolution))
    fail('IR_PATCH_INVALID', 'resolution must be connected or disconnected');
  if (
    !request.evidence ||
    request.evidence.kind !== 'user-confirmation' ||
    typeof request.evidence.note !== 'string' ||
    !request.evidence.note.trim()
  )
    fail('IR_EVIDENCE_REQUIRED', 'A user-confirmation evidence object with a note is required');
  if (typeof request.note !== 'string' || !request.note.trim() || request.note.length > 1000)
    fail('IR_REVISION_INVALID', 'A nonempty audit note of at most 1000 characters is required');
  const ir = structuredClone(state.ir);
  const crossing = ir.observations.crossings.find((item) => item.id === request.crossingId);
  if (!crossing) fail('IR_PATCH_INVALID', `Unknown crossing: ${request.crossingId}`);
  if (ir.provenance?.reader) ir.read_status = 'provisional';
  crossing.resolution = request.resolution;
  crossing.user_confirmation = {
    kind: 'user-confirmation',
    note: request.evidence.note.trim(),
    ...(typeof request.evidence.actor === 'string' ? { actor: request.evidence.actor } : {}),
    ...(typeof request.evidence.confirmed_at === 'string'
      ? { confirmed_at: request.evidence.confirmed_at }
      : {}),
  };
  const owners = crossingTargetOwners(ir.observations.crossings.map(({ id }) => id));
  for (const uncertainty of ir.uncertainties ?? []) {
    if (owners.get(uncertainty.target) === crossing.id)
      uncertainty.resolution_status = request.resolution;
  }
  validateIRLifecycle(ir);
  const hash = hashIR(ir);
  return freeze({
    ir,
    revision: state.revision + 1,
    hash,
    history: [
      ...structuredClone(state.history),
      {
        revision: state.revision + 1,
        action: 'crossing-confirmation',
        previousHash: state.hash,
        hash,
        crossingId: request.crossingId,
        resolution: request.resolution,
        evidence: structuredClone(request.evidence),
        note: request.note.trim(),
      },
    ],
  });
}

// A crossing decision alone cannot promote the entire Reader transcription.
export function applyReadingConfirmation(state, request) {
  validateIRRevision(state);
  if (request?.expectedRevision !== state.revision || request?.expectedHash !== state.hash)
    fail('IR_REVISION_CONFLICT', 'Revision or hash changed; reload before reviewing');
  if (typeof request.note !== 'string' || !request.note.trim() || request.note.length > 1000)
    fail('IR_EVIDENCE_REQUIRED', 'A review note of 1 to 1000 characters is required');
  const ir = structuredClone(state.ir);
  if (
    !isRecord(ir.provenance?.reader) ||
    !['photo', 'scan', 'screenshot'].includes(ir.source.kind) ||
    !['provisional', 'draft'].includes(ir.read_status)
  )
    fail('IR_PATCH_INVALID', 'Expected a provisional image Reader transcription');
  const crossings = new Map(ir.observations.crossings.map((c) => [c.id, c]));
  const owners = crossingTargetOwners(crossings.keys());
  const selected = request.abstractGates === undefined ? [] : request.abstractGates;
  if (!Array.isArray(selected) || new Set(selected).size !== selected.length)
    fail('IR_PATCH_INVALID', 'Expected distinct abstract gate IDs');
  const keep = request.keepFamilies === undefined ? [] : request.keepFamilies;
  if (!Array.isArray(keep) || new Set(keep).size !== keep.length)
    fail('IR_PATCH_INVALID', 'Expected distinct symbol observation IDs');
  const pending = new Set(keep);
  const familyQuestions = [];
  const groups = familyGroups(ir);
  for (const question of ir.uncertainties ?? []) {
    const { target, resolution_status } = question;
    const c = crossings.get(owners.get(target));
    const members = groups.get(question);
    if (
      members &&
      !owners.has(target) &&
      members.every(
        ({ id, symbol_observation: symbol }) =>
          selected.includes(id) && pending.has(symbol) && !owners.has(symbol),
      )
    ) {
      familyQuestions.push(question);
      for (const chip of members) pending.delete(chip.symbol_observation);
      continue;
    }
    if (!c?.user_confirmation || c.resolution !== resolution_status)
      fail('IR_READING_INCOMPLETE', 'Resolve all open Reader questions first');
  }
  if (pending.size) fail('IR_PATCH_INVALID', 'Unknown symbol family question');
  if (familyQuestions.length)
    ir.uncertainties = ir.uncertainties.filter((q) => !familyQuestions.includes(q));
  const components = new Map(ir.components.map((chip) => [chip.id, chip]));
  const abstractGates = selected.map((id) => {
    const chip = components.get(id);
    if (!chip || !canReviewAsGate(chip))
      fail(
        'IR_PATCH_INVALID',
        'Only standalone gates with all signal pins can be reviewed as abstract gates',
      );
    const original = { id, type: chip.type };
    for (const key of ['device_class', 'pins_unobserved'])
      if (Object.hasOwn(chip, key)) original[key] = chip[key];
    chip.type = canonicalLogicType(chip.type);
    chip.device_class = 'logic_gate';
    delete chip.pins_unobserved;
    return original;
  });
  ir.read_status = 'author-confirmed';
  if (!ir.components.length || !validateIRLifecycle(ir).topology.safe_for_full_netlist)
    fail('IR_READING_INCOMPLETE', 'Review the components and all crossings first');
  const hash = hashIR(ir);
  const revision = state.revision + 1;
  return freeze({
    ir,
    revision,
    hash,
    history: [
      ...structuredClone(state.history),
      {
        revision,
        action: 'reading-confirmation',
        ...(abstractGates.length && { abstractGates }),
        ...(familyQuestions.length && { familyQuestions, keepFamilies: [...keep] }),
        previousHash: state.hash,
        hash,
        note: request.note.trim(),
      },
    ],
  });
}

// Apply the same pin checks when confirming a transcription or reopening it.
function checkReviewedTerminals({ components, nets }) {
  for (const chip of components) {
    const pins = { ...chip.terminals, ...chip.power_terminals, ...chip.power_unit_connections };
    const namedGate =
      [undefined, 'logic'].includes(chip.device_class) &&
      LOGIC_GATE_TYPES.includes(canonicalLogicType(chip.type)) &&
      ['A', 'B', 'Y'].some((pin) => Object.hasOwn(chip.terminals, pin));
    if (
      ((chip.device_class === 'logic_gate' || standaloneGate(chip) || namedGate) &&
        (!canReviewAsGate(chip) || needsGateReview(chip))) ||
      chip.pins_unobserved?.length ||
      !Object.keys(pins).length ||
      Object.entries(pins).some(([pin, net]) => !pin.trim() || !net?.trim()) ||
      (chip.required_supply_pins !== undefined &&
        (!Array.isArray(chip.required_supply_pins) ||
          chip.required_supply_pins.some((pin) => !Object.hasOwn(pins, pin))))
    )
      fail('IR_READING_INCOMPLETE', `Check all terminals of ${chip.id} before review`);

    const reject = (message) => fail('IR_READING_INCOMPLETE', `${chip.id}: ${message}`);
    if (chip.value === 'LM393P') checkLm393Pins(chip, nets, reject);
    else if (chip.value === 'ADS8681W') checkAds8681wPins(chip, nets, reject);
    else checkGenericPins(chip, nets, reject);

    if (chip.value !== 'SN74HC74N' && !supportsPackage(chip.value)) continue;
    // Pin roles are fixed. Use the recorded rail names without inferring voltages.
    const ground = chip.power_unit_connections?.['7'];
    const power = chip.power_unit_connections?.['14'];
    if (!ground || !power || ground === power)
      fail('IR_READING_INCOMPLETE', `${chip.id}: expected connected, distinct pins 7 and 14`);
    try {
      if (chip.value === 'SN74HC74N') registerPins(chip);
      else packageGates(chip, { ground, power });
    } catch (error) {
      fail('IR_READING_INCOMPLETE', error.message);
    }
  }
}

const HISTORY_ACTIONS = new Set([
  'crossing-confirmation',
  'reading-confirmation',
  'render-request',
]);
const HEX64 = /^[0-9a-f]{64}$/u;
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

// The first entry's base hash has no signed snapshot, so a fully invented but
// self-consistent chain is still possible. What this rejects is a broken or
// truncated chain: wrong links, reordered entries, or a tail that is not the
// hash the state claims.
function checkHistory(state) {
  const { history, hash } = state;
  for (const [index, entry] of history.entries()) {
    if (
      !isRecord(entry) ||
      entry.revision !== index + 1 ||
      !HISTORY_ACTIONS.has(entry.action) ||
      !HEX64.test(entry.hash) ||
      !HEX64.test(entry.previousHash) ||
      (index > 0 && entry.previousHash !== history[index - 1].hash)
    )
      fail('IR_REVISION_INVALID', 'Invalid revision history chain');
  }
  if (history.length && history.at(-1).hash !== hash)
    fail('IR_REVISION_INVALID', 'Revision history does not end at the current hash');
}

/** Shape, hash and history-link check of a revision state; returns it unchanged. */
export function validateIRRevision(state) {
  requireRecord(state, 'IR revision state');
  if (
    !Number.isSafeInteger(state.revision) ||
    state.revision < 0 ||
    !Array.isArray(state.history) ||
    state.history.length !== state.revision
  )
    fail('IR_REVISION_INVALID', 'Invalid revision state');
  if (!HEX64.test(state.hash)) fail('IR_REVISION_INVALID', 'Invalid revision state');
  if (hashIR(state.ir) !== state.hash)
    fail('IR_HASH_MISMATCH', 'IR differs from its revision hash');
  checkHistory(state);
  return state;
}

export function applyRenderRevision(state, request) {
  validateIRRevision(state);
  requireRecord(request, 'render revision');
  if (request.expectedRevision !== state.revision || request.expectedHash !== state.hash)
    fail('IR_REVISION_CONFLICT', 'Revision or hash changed; reload before editing');
  if (
    Object.keys(request).some(
      (key) => !['expectedRevision', 'expectedHash', 'renderRequest', 'note'].includes(key),
    )
  )
    fail('IR_PATCH_UNSUPPORTED', 'Only render-request revisions are supported');
  requireRecord(request.renderRequest, 'renderRequest');
  if (
    !Object.keys(request.renderRequest).length ||
    Object.keys(request.renderRequest).some((key) => !REQUEST_FIELDS.includes(key))
  )
    fail('IR_PATCH_UNSUPPORTED', 'Unknown or empty render request patch');
  if (typeof request.note !== 'string' || !request.note.trim() || request.note.length > 1000)
    fail('IR_REVISION_INVALID', 'A nonempty audit note of at most 1000 characters is required');
  const ir = structuredClone(state.ir);
  ir.render_request = { ...ir.render_request, ...request.renderRequest };
  if (!PRESETS.includes(ir.render_request.preset))
    fail('IR_PATCH_UNSUPPORTED', 'Unknown output preset');
  if (
    ir.render_request.crossing_compatibility &&
    ir.render_request.crossing_compatibility !== 'standard' &&
    !['custom', 'legacy-textbook'].includes(ir.render_request.preset)
  )
    fail('IR_PATCH_UNSUPPORTED', 'Historical crossing display requires Custom or Legacy');
  validateIRLifecycle(ir);
  if (topologyFingerprint(ir) !== topologyFingerprint(state.ir))
    fail('IR_TOPOLOGY_CHANGED', 'A render revision must not change electrical topology');
  const hash = hashIR(ir);
  return freeze({
    ir,
    revision: state.revision + 1,
    hash,
    history: [
      ...structuredClone(state.history),
      {
        revision: state.revision + 1,
        action: 'render-request',
        previousHash: state.hash,
        hash,
        note: request.note.trim(),
        changes: structuredClone(request.renderRequest),
      },
    ],
  });
}
