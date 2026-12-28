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

const audits = new Map([
  ['sv-frontend', [sourceGoals, 'SVAudit.lean']],
  ['sequential-diagram', [diagramGoals, 'DiagramAudit.lean']],
  ['temporal-json', [temporalGoals, 'TemporalAudit.lean']],
  ['artifact-json', [artifactGoals, 'ArtifactAudit.lean']],
]);

function validAudits(proofs) {
  const shared = proofs.some(({ suite, modules }) =>
    suite === 'artifact-json' ? modules?.['SVAudit.lean'] : modules?.['ArtifactAudit.lean'],
  );
  const hash = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  if (shared) {
    const modules = proofs[0].modules;
    if (
      !modules ||
      proofs.length !== 4 ||
      [
        'ArtifactSource',
        'ArtifactBoard',
        'ArtifactDrivers',
        'ArtifactDrawing',
        'ArtifactSections',
        'ArtifactScan',
        'ArtifactPins',
        'ArtifactWide',
      ].some((name) => !hash(modules[name + '.lean'])) ||
      Object.hasOwn(modules, 'ArtifactFields.lean') ===
        Object.hasOwn(modules, 'ArtifactArrays.lean') ||
      !Object.values(modules).every(hash)
    )
      return false;
  }
  for (const { suite, goals, modules, axioms } of proofs) {
    if (!Array.isArray(axioms) || axioms.length || !Array.isArray(goals) || !goals.length)
      return false;
    const audit = audits.get(suite);
    if (!audit) continue;
    const [required, file] = audit;
    if (goals.length !== required.length || required.some((name, i) => goals[i] !== name))
      return false;
    if (!hash(modules?.[file])) return false;
    if (shared && JSON.stringify(modules) !== JSON.stringify(proofs[0].modules)) return false;
  }
  return true;
}

export const designFormat = 'hdl-design/3';

export async function hex(text) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function checkDesignBinding(cert, spec, diagram, doc, target, instances) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const hierarchy = spec.kind === 'hierarchy';
  const pins = !hierarchy && !!diagram;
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
  const [suite, goal, binding] = hierarchy
    ? ['elaboration', 'Hierarchy.Design.verified', 'AuditDesign.binding']
    : nested
      ? ['nested', 'NestedProof.correct', 'NestedAudit.binding']
      : spec.kind === 'composition'
        ? ['composition', 'CompositionProof.correct', 'CompositionAudit.binding']
        : ['sv-frontend', 'SVProof.correct', 'SVAudit.binding'];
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
    !validAudits(cert.proofs) ||
    first.suite !== suite ||
    (suite !== 'sv-frontend' && (!first.goals.includes(goal) || !first.goals.includes(binding))) ||
    overrides.some(({ name, value }) => record?.parameters?.[name] !== value) ||
    (!hierarchy &&
      (!same(record.overrides, overrides) ||
        (await hex(JSON.stringify(record.parameters))) !== hashes['parameters.json'])) ||
    (hierarchy
      ? record.top !== spec.top ||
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
        !same(decoder.record.parameters, record.parameters) ||
        decoder.record.hashes?.[ir] !== hashes[ir] ||
        (hierarchy
          ? decoder.suite !== 'elaboration-json' ||
            !decoder.goals.includes('WitnessProof.correct') ||
            !decoder.goals.includes('WitnessAudit.binding') ||
            decoder.record.hashes['source.v'] !== source ||
            decoder.record.hashes['elaboration.json'] !== hashes['elaboration.json']
          : decoder.suite !== 'temporal-json' ||
            !decoder.record.vector ||
            decoder.record.hashes['parameters.json'] !== hashes['parameters.json'] ||
            decoder.record.registers !== record.registers ||
            decoder.record.gates !== record.gates))) ||
    (raw &&
      (artifact.suite !== 'artifact-json' ||
        artifact.record?.module !== spec.top ||
        !same(artifact.record.parameters, record.parameters) ||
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
