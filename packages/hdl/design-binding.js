import { registerPins, registerTemplate } from '../logic-devices/sn74hc.js';

// The standalone and shared runners check the same ordered kernel output.
export const sourceGoals = [
  'HDL.accepted',
  'HDL.complete',
  'HDL.unique',
  'HDL.recognizes',
  'HDL.deterministic',
  'HDL.total',
  'HDL.uniqueOutputs',
  'HDL.sameCorrect',
  'SV.parses',
  'SV.projections',
  'SV.simultaneous',
  'SV.traces',
  'SV.verified',
  'SVProof.evidence',
  'SVProof.correct',
  'SVAudit.binding',
];

export const nestedGoals = [
  'HDL.accepted',
  'HDL.deterministic',
  'HDL.total',
  'HDL.uniqueOutputs',
  'HDL.sameCorrect',
  'SV.traces',
  'Composition.localEq',
  'Composition.simultaneous',
  'Composition.traces',
  'Nested.connections',
  'Nested.isolated',
  'Nested.network',
  'Nested.sampled',
  'Nested.simultaneous',
  'Nested.histories',
  'Nested.verified',
  'NestedProof.recursiveEq',
  'NestedProof.evidence',
  'NestedProof.correct',
  'NestedAudit.binding',
];

export const diagramGoals = [
  'Diagram.invert',
  'Diagram.clear',
  'Diagram.rising',
  'Diagram.one',
  'Diagram.traces',
  'Diagram.verified',
  'DiagramProof.controls',
  'DiagramProof.orderOK',
  'DiagramProof.coversOK',
  'DiagramProof.schematic',
  'DiagramProof.evidence',
  'DiagramProof.correct',
  'DiagramAudit.binding',
];

export const temporalGoals = [
  'Temporal.lossless',
  'Temporal.done',
  'Temporal.exactDecode',
  'Temporal.unique',
  'Temporal.traces',
  'TemporalProof.tokens',
  'TemporalProof.config',
  'TemporalProof.params',
  'TemporalProof.ir',
  'TemporalProof.evidence',
  'TemporalProof.correct',
  'TemporalAudit.binding',
  'TemporalAudit.raw',
  'TemporalAudit.readIR',
];

export const artifactGoals = [
  'Artifact.exactDecode',
  'Artifact.unique',
  'Artifact.wires',
  'Artifact.histories',
  'Artifact.traces',
  'Artifact.verified',
  'ArtifactCase.evidence',
  'ArtifactProof.instanceTokens',
  'ArtifactProof.instanceTree',
  'ArtifactProof.instanceTable',
  'ArtifactProof.sheetTokens',
  'ArtifactProof.sheetTree',
  'ArtifactProof.sheetPins',
  'ArtifactProof.decoded',
  'ArtifactProof.correct',
  'ArtifactAudit.binding',
];

export const compositionGoals = [
  'HDL.accepted',
  'HDL.deterministic',
  'HDL.total',
  'HDL.uniqueOutputs',
  'HDL.sameCorrect',
  'SV.traces',
  'Composition.shared',
  'Composition.isolated',
  'Composition.changeView',
  'Composition.composeEq',
  'Composition.solutions',
  'Composition.sampled',
  'Composition.simultaneous',
  'Composition.traces',
  'Composition.verified',
  'CompositionProof.evidence',
  'CompositionProof.correct',
  'CompositionAudit.binding',
];

export const elaborationGoals = [
  'Hierarchy.tailSound',
  'Hierarchy.tailComplete',
  'Hierarchy.count',
  'Hierarchy.index',
  'Hierarchy.stepSound',
  'Hierarchy.stepComplete',
  'Hierarchy.runSound',
  'Hierarchy.runComplete',
  'Hierarchy.certify',
  'Hierarchy.complete',
  'Hierarchy.unique',
  'Hierarchy.Packed.rangeAt',
  'Hierarchy.Packed.laneAt',
  'Hierarchy.Packed.bodySound',
  'Hierarchy.Packed.sound',
  'Hierarchy.Design.chain',
  'Hierarchy.Design.lexical',
  'Hierarchy.Design.expansion',
  'Hierarchy.Design.packedBits',
  'Hierarchy.Design.graph',
  'Hierarchy.Design.verified',
  'AuditDesign.binding',
];

export const witnessGoals = [
  'Temporal.lossless',
  'Temporal.done',
  'Witness.full',
  'Witness.exactDecode',
  'Witness.exactGraph',
  'Witness.unique',
  'Hierarchy.Design.verified',
  'WitnessProof.witness',
  'WitnessProof.logic',
  'WitnessProof.correct',
  'WitnessAudit.binding',
];

// Keep the shared runner and the workbench on the same proof templates.
// Count the logical wire hints, not the physical wire records on the sheet.
export const sharedHintLimit = 40;
export const directRegisterLimit = 64;
export function splitProof(hints, diagramLength) {
  return hints > sharedHintLimit || diagramLength > 8192;
}
export function fieldProof(indexed, hints) {
  if (indexed && hints >= 178) return 'ArtifactRender';
  return hints > 90 ? 'ArtifactArrays' : 'ArtifactFields';
}
export function jointProof(indexed, registers, paths) {
  return indexed && registers > directRegisterLimit && paths.length > 0
    ? 'ArtifactDeep'
    : 'ArtifactWide';
}

// Each independent runner needs its own proof and auditor. Wide legacy
// diagrams use a specialized proof under its repository filename.
const audits = new Map([
  ['sv-frontend', [sourceGoals, 'SVAudit.lean', 'SVProof.lean']],
  ['nested', [nestedGoals, 'NestedAudit.lean', 'NestedProof.lean']],
  [
    'sequential-diagram',
    [
      diagramGoals,
      'DiagramAudit.lean',
      'DiagramProof.lean',
      'WideProof.lean',
      'ArtifactDrawing.lean',
    ],
  ],
  ['temporal-json', [temporalGoals, 'TemporalAudit.lean', 'TemporalProof.lean']],
  [
    'artifact-json',
    [artifactGoals, 'ArtifactAudit.lean', 'ArtifactProof.lean', 'ArtifactWide.lean'],
  ],
  ['composition', [compositionGoals, 'CompositionAudit.lean', 'CompositionProof.lean']],
  ['elaboration', [elaborationGoals, 'AuditDesign.lean', 'CheckDesign.lean']],
  ['elaboration-json', [witnessGoals, 'WitnessAudit.lean', 'WitnessProof.lean']],
]);

// The browser checks which modules each proof needs. Only an offline
// replay can recompile the local sources and compare their actual digests.
const syntax = [
  'Lexer',
  'Grammar',
  'Scalar',
  'Equations',
  'Equivalence',
  'Validation',
  'ReadArtifact',
];
const sequential = [
  ...syntax,
  'Lowering',
  'Sequential',
  'SVBits',
  'SVGrammar',
  'SVTrace',
  'ReadSV',
];
const composition = [
  'Hierarchy',
  'Composition',
  'VerifyComposition',
  'Emission',
  'ReadComposition',
];
const nestedInputs = [...composition, 'Nested', 'LeafTrace', 'VerifyNested', 'ReadNested'];
const diagramInputs = ['Encoded', 'PinLogic', 'Diagram', 'Extract', 'ReadDiagram'];
const jointInputs = ['ArtifactJSON', 'ArtifactTables', 'ReadArtifactJSON', 'ArtifactLink'];
const decoding = ['Temporal', 'ReadTemporal'];
const hierarchyInputs = ['HierarchySyntax', 'Packed', 'Parameters', 'Elaborate', 'Soundness'];
const independent = {
  elaboration: [...syntax, ...hierarchyInputs],
  'elaboration-json': [...sequential, ...hierarchyInputs, ...decoding, 'CheckDesign', 'Witness'],
  'sv-frontend': sequential,
  composition: [...sequential, ...composition],
  nested: [...sequential, ...nestedInputs],
  'sequential-diagram': [...sequential, ...diagramInputs],
  'temporal-json': [...sequential, ...decoding],
  'artifact-json': [
    ...sequential,
    ...decoding,
    ...nestedInputs,
    ...diagramInputs,
    ...jointInputs,
    'TemporalProof',
    'ConeIndex',
  ],
};
const common = [
  ...sequential,
  'Temporal',
  'TemporalAudit',
  ...nestedInputs,
  ...diagramInputs,
  'ConeIndex',
  'ConeLookup',
  'DiagramAudit',
  ...jointInputs,
  'ArtifactChunks',
  'ArtifactAudit',
];
const hash = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

function exactKeys(record, keys) {
  return (
    record !== null &&
    typeof record === 'object' &&
    !Array.isArray(record) &&
    Object.keys(record).length === keys.length &&
    keys.every((key) => Object.hasOwn(record, key))
  );
}

// Module digests and scalar receipt fields are maps. Source files and
// design options below still bind the exact serialized bytes.
function sameFields(a, b) {
  if (a === b) return true;
  if (!a || typeof a !== 'object' || Array.isArray(a)) return false;
  const keys = Object.keys(a);
  return exactKeys(b, keys) && keys.every((key) => Object.is(a[key], b[key]));
}

// A high and a low reset can share the same net. Compare the physical
// PRE/CLR position for each bit, including the spare half of an odd bank.
function validControls({ components, source }, { clock, reset }, registers) {
  const ports = source?.sequential_ports;
  if (
    !Array.isArray(ports) ||
    !Array.isArray(registers) ||
    !sameFields(clock, { name: clock.name, edge: 'posedge' }) ||
    !sameFields(reset, { name: reset.name, kind: 'async', active: 0 }) ||
    clock.name === reset.name ||
    ![clock.name, reset.name].every((name) =>
      ports.some((p) => p.direction === 'input' && p.name === name && p.net === name),
    )
  )
    return false;
  const units = Object.values(registerTemplate().package_units);
  const expected = new Set(
    Array.from({ length: Math.ceil(registers.length / 2) }, (_, i) => 'U' + (i + 1)),
  );
  for (const chip of components) {
    if (chip.value !== 'SN74HC74N') continue;
    if (!expected.delete(chip.id)) return false;
    const pins = registerPins(chip);
    if (pins[7] !== 'GND' || pins[14] !== 'VCC') return false;
    const offset = (Number(chip.id.slice(1)) - 1) * 2;
    for (const [i, { CLK, PRE, CLR, D }] of units.entries()) {
      const reg = registers[offset + i];
      if (
        pins[CLK] !== (reg ? clock.name : 'GND') ||
        pins[PRE] !== (reg?.reset === 1 ? reset.name : 'VCC') ||
        pins[CLR] !== (reg?.reset === 0 ? reset.name : 'VCC') ||
        (!reg && pins[D] !== 'GND')
      )
        return false;
    }
  }
  return expected.size === 0;
}

// Validate the circuit against the preview before looking at the module
// list. A truncated shared list must not opt out of the electrical checks.
function validRecords(proofs, diagram, target, kind) {
  const source = proofs[0].record;
  if (kind === 'hierarchy') {
    const fields = ['parameters', 'tokens', 'flat', 'scalar', 'gates'];
    const decoded = proofs[1].record;
    return (
      exactKeys(source, [...fields, 'top', 'version', 'source', 'witness', 'logic']) &&
      exactKeys(decoded, [...fields, 'module', 'hashes']) &&
      exactKeys(decoded.hashes, ['source.v', 'logic.json', 'elaboration.json']) &&
      source.version === 'hdl-elaboration/1' &&
      (!target || source.gates === target.nodes?.length) &&
      ['tokens', 'flat', 'scalar', 'gates'].every(
        (k) =>
          Number.isSafeInteger(source[k]) &&
          source[k] >= (k === 'gates' ? 0 : 1) &&
          source[k] === decoded[k],
      )
    );
  }
  const vector = kind === 'sequential';
  const core = target?.core;
  const temporal = proofs[diagram ? 2 : 1].record;
  const fields = ['module', 'parameters', 'registers', 'gates', 'hashes'];
  const inputs = ['sequential.json', 'parameters.json'];
  if (
    !exactKeys(source, [
      ...fields,
      'overrides',
      'tokens',
      'clock',
      'reset',
      vector ? 'vector' : 'paths',
    ]) ||
    !exactKeys(source.hashes, [
      ...inputs,
      'source.sv',
      'hints.json',
      ...(vector ? [] : ['instances.json']),
    ]) ||
    !exactKeys(temporal, [...fields, 'vector']) ||
    !exactKeys(temporal.hashes, inputs) ||
    !hash(source.hashes['hints.json']) ||
    (vector && source.vector !== true) ||
    !Number.isSafeInteger(source.tokens) ||
    source.tokens < 1 ||
    !source.clock?.name ||
    !source.reset?.name ||
    !Number.isSafeInteger(source.gates) ||
    source.gates < 0 ||
    !Number.isSafeInteger(source.registers) ||
    source.registers < 1 ||
    (core &&
      (core.registers.length !== source.registers ||
        core.logic.nodes.length !== source.gates ||
        !sameFields(core.clock, source.clock) ||
        !sameFields(core.reset, source.reset)))
  )
    return false;
  if (diagram) {
    const board = proofs[1].record;
    if (
      !validControls(diagram, source, core?.registers) ||
      !exactKeys(board, ['module', 'registers', 'components', 'hashes']) ||
      !exactKeys(board.hashes, ['sequential.json', 'diagram.json', 'hints.json']) ||
      !hash(board.hashes['hints.json']) ||
      source.hashes['hints.json'] === board.hashes['hints.json'] ||
      board.module !== source.module ||
      board.registers !== source.registers ||
      board.components !== diagram.components.length
    )
      return false;
  }
  return (
    (!diagram && vector) ||
    exactKeys(proofs.at(-1).record, [
      'module',
      'parameters',
      'registers',
      'paths',
      'components',
      'hashes',
    ])
  );
}

// One hint per data input, Q bit and logic node. The diagram's control
// ports have already been checked against the physical register pins.
function hintCount(diagram, record) {
  const controls = [record.clock.name, record.reset.name];
  const inputs = diagram.source.sequential_ports.filter(
    (p) => p.direction === 'input' && !controls.includes(p.name),
  );
  return inputs.length + record.registers + record.gates;
}

// The independent joint proof reimports the source and, when present,
// the drawing. Require the case for those exact inputs, including the
// original wide templates used by the 16-bit archive.
function validIndependentJoint(modules, first, diagram) {
  const vector = first.suite === 'sv-frontend';
  const hints = diagram ? hintCount(diagram, first.record) : 0;
  const wide = hints > sharedHintLimit;
  const split = diagram && splitProof(hints, JSON.stringify(diagram).length);
  const names = [
    ...independent['artifact-json'],
    vector ? 'SheetCase' : diagram ? 'JointCase' : 'TableCase',
    ...(vector ? ['SVProof', wide ? 'ArtifactSource' : 'SVEvidence'] : ['NestedProof']),
    ...(diagram ? [wide ? 'ArtifactDrawing' : 'DiagramProof'] : []),
    ...(wide ? ['ConeLookup', 'ArtifactBoard', 'ArtifactDrivers'] : []),
    ...(split
      ? ['ArtifactChunks', 'ArtifactSections', 'ArtifactScan', 'ArtifactFields', 'ArtifactPins']
      : []),
    split ? 'ArtifactWide' : 'ArtifactProof',
    'ArtifactAudit',
  ];
  return exactKeys(modules, ['lean-toolchain', ...names.map((name) => name + '.lean')]);
}

function validShared(proofs, diagram) {
  const { modules, suite, record } = proofs[0];
  if (!modules || proofs.length !== 4 || (suite !== 'nested' && suite !== 'sv-frontend'))
    return false;
  const nested = suite === 'nested';
  const ports = diagram?.source?.sequential_ports;
  if (
    !Array.isArray(ports) ||
    (nested && (!Array.isArray(record.paths) || record.paths.some((p) => typeof p !== 'string')))
  )
    return false;

  const size = hintCount(diagram, record);
  const indexed = Object.hasOwn(modules, 'ArtifactIndexed.lean');
  if (size <= sharedHintLimit || (nested && !indexed)) return false;
  const fields = fieldProof(indexed, size);
  const names = [
    ...common,
    jointProof(indexed, record.registers, nested ? record.paths : []),
    ...(indexed
      ? [
          'ArtifactIndexed',
          'ArtifactLayout',
          'ArtifactRouted',
          'ConeSchedule',
          'ConeTheory',
          'IndexedOutputs',
          'ParseStep',
        ]
      : ['ArtifactBoard', 'ArtifactDrivers', 'ArtifactDrawing', 'ArtifactPins', 'ArtifactSource']),
    ...(indexed && record.registers > directRegisterLimit ? ['ArtifactBanks'] : []),
    ...(nested
      ? ['NestedLookup', 'NestedSyntax', 'NestedWide', 'NestedAudit', 'JointCase']
      : ['SVAudit', 'SVProof', 'SheetCase']),
    ...(indexed && !nested ? ['ArtifactVector', 'ArtifactCut'] : []),
    ...(fields === 'ArtifactRender'
      ? ['ArtifactReader', 'ArtifactTemporal', 'ArtifactOffsets', 'ArtifactSegments']
      : ['ReadTemporal', 'TemporalProof', 'ArtifactSections', 'ArtifactScan']),
    fields,
  ];
  const values = Object.values(modules);
  return (
    values.length === names.length + 1 &&
    new Set(values).size === values.length &&
    hash(modules['lean-toolchain']) &&
    names.every((name) => hash(modules[name + '.lean']))
  );
}

function validAudits(proofs, diagram) {
  if (proofs.some((p) => !p || typeof p !== 'object')) return false;
  // A shared run includes the other suites' audit modules. Check key
  // presence so that a null digest cannot masquerade as a separate run.
  const shared = proofs.some(({ suite, modules }) => {
    if (!modules) return false;
    if (Object.hasOwn(modules, 'ArtifactIndexed.lean')) return true;
    for (const [other, [, file]] of audits)
      if (suite !== other && Object.hasOwn(modules, file)) return true;
    return false;
  });
  if (shared && !validShared(proofs, diagram)) return false;
  const dependencies = new Map();
  for (const { suite, goals, modules, axioms } of proofs) {
    if (!Array.isArray(axioms) || axioms.length || !Array.isArray(goals) || !goals.length)
      return false;
    const audit = audits.get(suite);
    if (!audit) return false;
    const [required, file, ...alternatives] = audit;
    if (goals.length !== required.length || required.some((name, i) => goals[i] !== name))
      return false;
    if (!hash(modules?.[file])) return false;
    if (shared) {
      if (!sameFields(modules, proofs[0].modules)) return false;
    } else {
      const names = alternatives.filter((name) => Object.hasOwn(modules, name));
      // Independent manifests may use older proof names. Every one must
      // still contain the parser it ran and agree on shared dependencies.
      if (
        names.length !== 1 ||
        (suite === 'artifact-json'
          ? !validIndependentJoint(modules, proofs[0], diagram)
          : !independent[suite].every((name) => Object.hasOwn(modules, name + '.lean'))) ||
        (suite === 'sv-frontend' &&
          Object.hasOwn(modules, 'SVEvidence.lean') ===
            Object.hasOwn(modules, 'ArtifactSource.lean')) ||
        (suite !== 'elaboration' && !hash(modules['lean-toolchain'])) ||
        new Set(Object.values(modules)).size !== Object.keys(modules).length
      )
        return false;
      for (const [name, digest] of Object.entries(modules)) {
        if (!hash(digest) || (dependencies.has(name) && dependencies.get(name) !== digest))
          return false;
        dependencies.set(name, digest);
      }
    }
  }
  return true;
}

export const designFormat = 'hdl-design/3';

export async function hex(text) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function checkDesignBinding(cert, spec, diagram, doc, target, instances) {
  if (
    cert?.format === designFormat &&
    (!exactKeys(cert, ['format', 'lean', 'spec', 'diagram', 'binding', 'scope', 'proofs']) ||
      !exactKeys(cert.binding, ['document', 'hashes', 'options']) ||
      !Array.isArray(cert.proofs) ||
      !cert.proofs.every((p) => exactKeys(p, ['suite', 'goals', 'axioms', 'modules', 'record'])))
  )
    throw Error('证明记录字段不匹配');
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const hierarchy = spec.kind === 'hierarchy';
  const pins = !hierarchy && !!diagram;
  if (pins && !target && cert?.format === designFormat) {
    // A saved document can be verified without a preceding map request.
    const { readTemporalDesign } = await import('./sequential-hierarchy.js');
    target = readTemporalDesign(spec).ir;
  }
  const sourceName = hierarchy ? 'source.v' : 'source.sv';
  const ir = hierarchy ? 'logic.json' : 'sequential.json';
  const source = await hex(spec.source);
  const drawing = diagram ? await hex(JSON.stringify(diagram)) : undefined;
  const hashes = cert?.binding?.hashes;
  const required = hierarchy ? [ir, 'elaboration.json'] : [ir, 'parameters.json'];
  if (spec.kind === 'composition') required.push('instances.json');
  const first = cert?.proofs?.[0];
  const second = cert?.proofs?.[1];
  const jsonProof = [designFormat, 'hdl-design/2'].includes(cert?.format);
  const decoder = cert?.proofs?.[pins ? 2 : 1];
  const raw = cert?.format === designFormat && (pins || spec.kind === 'composition');
  const artifact = cert?.proofs?.at(-1);
  const paths =
    jsonProof && spec.kind === 'composition'
      ? Array.isArray(instances)
        ? instances.map((i) => i?.path)
        : undefined
      : first?.record?.paths;
  const nested =
    spec.kind === 'composition' &&
    Array.isArray(paths) &&
    paths.some((path) => typeof path === 'string' && path.split('.').length > 2);
  const suite = hierarchy
    ? 'elaboration'
    : nested
      ? 'nested'
      : spec.kind === 'composition'
        ? 'composition'
        : 'sv-frontend';
  const record = first?.record;
  const overrides = spec.params.map((pair) => {
    const [name, value] = pair.split('=');
    return { name, value: Number(value) };
  });
  if (
    (!jsonProof && (cert?.format !== 'hdl-design/1' || nested)) ||
    cert.lean !== '4.8.0' ||
    (spec.kind === 'composition' &&
      (!Array.isArray(paths) ||
        !paths.length ||
        !same(record?.paths, paths) ||
        (jsonProof && hashes?.['instances.json'] !== (await hex(JSON.stringify(instances)))) ||
        !paths.every((path) => typeof path === 'string' && path.startsWith(spec.top + '.')) ||
        new Set(paths).size !== paths.length)) ||
    cert.scope !== (pins ? 'source-ir-pins' : 'source-ir') ||
    !same(cert.spec, spec) ||
    !same(cert.diagram, diagram) ||
    !same(cert.binding?.document, doc) ||
    cert.binding.options !== (await hex(JSON.stringify({ spec, document: doc }))) ||
    hashes?.[sourceName] !== source ||
    hashes['diagram.json'] !== drawing ||
    required.some(
      (key) => typeof hashes[key] !== 'string' || !/^[0-9a-f]{64}$/.test(hashes[key]),
    ) ||
    (target && hashes[ir] !== (await hex(JSON.stringify(target)))) ||
    !Array.isArray(cert.proofs) ||
    cert.proofs.length !== (pins ? 2 : 1) + Number(jsonProof) + Number(raw) ||
    (cert.format === designFormat &&
      (!exactKeys(hashes, [sourceName, ...required, ...(diagram ? ['diagram.json'] : [])]) ||
        !validRecords(cert.proofs, diagram, target, spec.kind))) ||
    !validAudits(cert.proofs, diagram) ||
    first.suite !== suite ||
    overrides.some(({ name, value }) => record?.parameters?.[name] !== value) ||
    (!hierarchy &&
      (!Array.isArray(record.overrides) ||
        record.overrides.length !== overrides.length ||
        overrides.some((entry, i) => !sameFields(entry, record.overrides[i])) ||
        (await hex(JSON.stringify(record.parameters))) !== hashes['parameters.json'])) ||
    (hierarchy
      ? !exactKeys(
          record.parameters,
          overrides.map((p) => p.name),
        ) ||
        record.top !== spec.top ||
        record.source !== source ||
        record.logic !== hashes[ir] ||
        record.witness !== hashes['elaboration.json']
      : record.module !== spec.top ||
        record.hashes[sourceName] !== source ||
        record.hashes[ir] !== hashes[ir] ||
        record.hashes['parameters.json'] !== hashes['parameters.json'] ||
        record.hashes['instances.json'] !== hashes['instances.json']) ||
    (jsonProof &&
      (decoder.record?.module !== spec.top ||
        !sameFields(decoder.record.parameters, record.parameters) ||
        decoder.record.hashes?.[ir] !== hashes[ir] ||
        (hierarchy
          ? decoder.suite !== 'elaboration-json' ||
            decoder.record.hashes['source.v'] !== source ||
            decoder.record.hashes['elaboration.json'] !== hashes['elaboration.json']
          : decoder.suite !== 'temporal-json' ||
            decoder.record.vector !== true ||
            decoder.record.hashes['parameters.json'] !== hashes['parameters.json'] ||
            decoder.record.registers !== record.registers ||
            decoder.record.gates !== record.gates))) ||
    (raw &&
      (artifact.suite !== 'artifact-json' ||
        artifact.record?.module !== spec.top ||
        !sameFields(artifact.record.parameters, record.parameters) ||
        !same(artifact.record.paths, spec.kind === 'composition' ? paths : []) ||
        artifact.record.registers !== record.registers ||
        artifact.record.components !== (diagram?.components.length ?? 0) ||
        Object.keys(artifact.record.hashes ?? {}).length !== required.length + 1 + Number(pins) ||
        [sourceName, ...required, ...(pins ? ['diagram.json'] : [])].some(
          (name) => artifact.record.hashes[name] !== hashes[name],
        ))) ||
    (pins &&
      (second.suite !== 'sequential-diagram' ||
        second.record.hashes[ir] !== hashes[ir] ||
        second.record.hashes['diagram.json'] !== drawing))
  )
    throw Error('证明与本次源码、参数或图稿不匹配');
}
