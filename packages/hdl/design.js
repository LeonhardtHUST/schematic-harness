// HDL names never become filenames, commands or proof scripts.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, promisify } from 'node:util';
import { parseUniqueJson } from '../core/json-text.js';
import { topologicalNodes } from '../logic/index.js';
import { buildSchematic } from './import.js';
import { parseParameters } from './parameters.js';
import { readHierarchy } from './read-hierarchy.js';
import { readSequential } from './sequential.js';
import { readSequentialHierarchy } from './sequential-hierarchy.js';
import {
  checkSequentialDiagram,
  mapSequentialDiagram,
  sequentialWireHints,
} from './sequential-diagram.js';
import { designFormat } from './design-binding.js';
import { withProofSlot } from './proof.js';

const run = promisify(execFile);
const sha = (text) => createHash('sha256').update(text).digest('hex');
const size = 1024 * 1024;
const identifier = /^[A-Za-z_][A-Za-z0-9_$]{0,127}$/;
const fields = ['source', 'kind', 'top', 'params', 'mode'];

function parse(spec) {
  const { source, kind, top, params, mode } = spec;
  if (
    Object.keys(spec).length !== fields.length ||
    !fields.every((k) => Object.hasOwn(spec, k)) ||
    !['hierarchy', 'sequential', 'composition'].includes(kind) ||
    !['gates', 'packages', 'ir'].includes(mode) ||
    typeof top !== 'string' ||
    !identifier.test(top) ||
    !Array.isArray(params) ||
    params.length > 128 ||
    params.some((p) => typeof p !== 'string' || p.length > 134) ||
    typeof source !== 'string' ||
    !source.isWellFormed() ||
    Buffer.byteLength(source) > size
  )
    throw Error('请核对源码、顶层、参数和映射方式，源码上限为 1 MiB');
  const parameters = parseParameters(params);
  if (kind === 'hierarchy') return readHierarchy(source, { top, parameters, witness: true });
  if (kind === 'composition') return readSequentialHierarchy(source, { top, parameters });
  const parsed = readSequential(source, { vector: true, parameters });
  parsed.ir.core.logic.nodes = topologicalNodes(parsed.ir.core.logic);
  return parsed;
}

// Rebuild from source for every verification. Spatial edits do not alter
// the electrical IR. Check the submitted connections before starting Lean.
export function prepareDesign(spec, current) {
  const parsed = parse(spec);
  const { mode, kind } = spec;
  const logic = parsed.logic ?? parsed.ir.core.logic;
  const target = parsed.logic ?? parsed.ir;
  if (logic.module !== spec.top) throw Error('顶层名称不匹配');
  let diagram = null,
    contract;
  if (mode === 'ir') {
    if (current !== undefined) throw Error('仅核验源码与 IR 时不能附带图稿');
  } else if (kind === 'hierarchy') {
    const gates = logic.nodes.filter((g) => g.args.length).length;
    if (gates > (mode === 'gates' ? 100 : 600)) throw Error('器件数量超限，请选择仅核验 IR');
    const mapped = buildSchematic(parsed, mode);
    if (mapped.comparison.status !== 'PASS' || mapped.ir.components.length > 100)
      throw Error('图稿映射未通过，请选择仅核验 IR');
    if (current !== undefined && !isDeepStrictEqual(current, mapped.ir))
      throw Error('当前电气图稿与层次展开结果不符');
    diagram = mapped.ir;
    contract = mapped.contract;
  } else {
    diagram = current === undefined ? mapSequentialDiagram(target, { mode }) : current;
    checkSequentialDiagram(target, diagram);
    if (
      diagram.components.some(
        (c) => c.value !== 'SN74HC74N' && (c.device_class === 'logic_gate') !== (mode === 'gates'),
      )
    )
      throw Error('当前组合器件与映射方式不符');
  }
  const files =
    kind === 'hierarchy'
      ? {
          'source.v': spec.source,
          'logic.json': JSON.stringify(target),
          'elaboration.json': JSON.stringify(parsed.witness),
        }
      : {
          'source.sv': spec.source,
          'sequential.json': JSON.stringify(target),
          'parameters.json': JSON.stringify(parsed.parameters ?? {}),
          ...(parsed.instances && { 'instances.json': JSON.stringify(parsed.instances) }),
        };
  if (diagram) files['diagram.json'] = JSON.stringify(diagram);
  if (Object.values(files).some((text) => Buffer.byteLength(text) > 8 * size))
    throw Error('展开文件超过 8 MiB');
  const preview = {
    diagram,
    contract,
    target,
    ...(parsed.instances && { instances: parsed.instances }),
    gates: logic.nodes.length,
    registers: parsed.ir?.core.registers.length ?? 0,
  };
  return { preview, files };
}

async function certify(spec, diagram, document, files, lean, signal, replay) {
  const format = replay?.format ?? designFormat;
  const legacy = format === 'hdl-design/1';
  const dir = await mkdtemp(join(tmpdir(), 'hdl-design-'));
  const env = { SCHEMATIC_LEAN: lean };
  for (const key of [
    'PATH',
    'SystemRoot',
    'WINDIR',
    'TEMP',
    'TMP',
    'TMPDIR',
    'HOME',
    'USERPROFILE',
    'ELAN_HOME',
  ])
    if (process.env[key]) env[key] = process.env[key];
  // The shared runner is synchronous. Let it finish its current Lean child
  // and stop before the next one, retaining the slot through cleanup.
  function cancel() {
    try {
      writeFileSync(env.SCHEMATIC_AUDIT_CANCEL, '');
    } catch {
      // If the marker cannot be created, runAudit still rejects the result.
    }
  }
  if (signal) {
    env.SCHEMATIC_AUDIT_CANCEL = join(dir, '.cancelled');
    signal.addEventListener('abort', cancel, { once: true });
  }
  try {
    const hashes = {};
    for (const [file, text] of Object.entries(files)) {
      hashes[file] = sha(text);
      await writeFile(join(dir, file), text, { flag: 'wx' });
    }
    const { stdout } = await run(lean, ['--version'], {
      env,
      cwd: dir,
      timeout: 10000,
      signal,
      windowsHide: true,
    });
    if (!stdout.startsWith('Lean (version 4.8.0,')) throw Error('Lean 4.8.0 required');
    const { kind, top, params } = spec;
    const hierarchy = kind === 'hierarchy';
    const nested =
      kind === 'composition' &&
      JSON.parse(files['instances.json']).some(({ path }) => path.split('.').length > 2);
    if (legacy && nested) throw Error('Nested design requires hdl-design/2');
    const check = hierarchy
      ? 'elaboration'
      : nested
        ? 'nested'
        : kind === 'composition'
          ? 'composition'
          : 'sv-frontend';
    const ir = hierarchy ? 'logic.json' : 'sequential.json';
    async function runAudit(suite, args, shared = false) {
      signal?.throwIfAborted();
      const script = fileURLToPath(
        new URL('../../formal/lean/' + suite + '/replay.mjs', import.meta.url),
      );
      const { stdout } = await run(
        process.execPath,
        [script, ...(shared ? ['--workbench'] : []), '--check', ...args],
        {
          env,
          cwd: dir,
          timeout: 600000,
          killSignal: 'SIGKILL',
          maxBuffer: 1024 * 1024,
          windowsHide: true,
        },
      );
      signal?.throwIfAborted();
      const report = parseUniqueJson(stdout);
      if (!report.version.startsWith('Lean (version 4.8.0,')) throw Error('Invalid audit');
      return report;
    }
    function checked(suite, report, modules = report.hashes) {
      if (
        !Array.isArray(report.axioms) ||
        report.axioms.length ||
        !Array.isArray(report.goals) ||
        !report.goals.length
      )
        throw Error('Invalid audit');
      const record = suite === 'elaboration' ? report.checks[0] : report.receipts[0];
      const digests =
        suite === 'elaboration'
          ? {
              'source.v': record.source,
              'elaboration.json': record.witness,
              'logic.json': record.logic,
            }
          : record.hashes;
      for (const key of Object.keys(hashes)) {
        const required =
          suite === 'sequential-diagram'
            ? key === ir || key === 'diagram.json'
            : suite === 'temporal-json'
              ? key === ir || key === 'parameters.json'
              : key !== 'diagram.json';
        if ((required || suite === 'artifact-json') && digests[key] !== hashes[key])
          throw Error('File binding mismatch');
      }
      return { suite, goals: report.goals, axioms: report.axioms, modules, record };
    }
    const audit = async (suite, args) => checked(suite, await runAudit(suite, args));
    const args = hierarchy
      ? ['source.v', '.', top]
      : ['source.sv', kind === 'composition' ? top : '--vector', '--ir', ir];
    const input = [...args, ...params.flatMap((p) => ['--param', p])];
    // Wide drawings need the segmented source and board proofs. Older
    // certificates retain their original, separately compiled module lists.
    const shared =
      format === designFormat &&
      kind === 'sequential' &&
      diagram &&
      (!replay || replay.proofs?.[0]?.modules?.['ArtifactAudit.lean']) &&
      sequentialWireHints(JSON.parse(files[ir])).length > 40;
    const proofs = [];
    if (!shared) {
      proofs.push(await audit(check, input));
      if (diagram && !hierarchy)
        proofs.push(await audit('sequential-diagram', [ir, 'diagram.json']));
      if (!legacy)
        proofs.push(
          hierarchy
            ? await audit('elaboration-json', input)
            : await audit('temporal-json', [ir, 'parameters.json']),
        );
    }
    if (format === designFormat && !hierarchy && (diagram || kind === 'composition')) {
      const report = await runAudit(
        'artifact-json',
        [
          'source.sv',
          top,
          '--ir',
          ir,
          ...(kind === 'composition' ? ['--instances', 'instances.json'] : []),
          ...(diagram ? ['--diagram', 'diagram.json'] : []),
          ...params.flatMap((p) => ['--param', p]),
        ],
        shared,
      );
      if (shared)
        for (const suite of ['sv-frontend', 'sequential-diagram', 'temporal-json'])
          proofs.push(checked(suite, report.audits[suite], report.hashes));
      proofs.push(checked('artifact-json', report));
    }
    return {
      format,
      lean: '4.8.0',
      spec,
      diagram,
      binding: { document, hashes, options: sha(JSON.stringify({ spec, document })) },
      scope: diagram && !hierarchy ? 'source-ir-pins' : 'source-ir',
      proofs,
    };
  } finally {
    signal?.removeEventListener('abort', cancel);
    await rm(dir, { recursive: true, force: true });
  }
}

export async function proveDesign(spec, current, document, lean, signal) {
  if (current === undefined && spec.mode !== 'ir') throw Error('请先生成或打开对应的图稿');
  const { preview, files } = prepareDesign(spec, current);
  return withProofSlot(lean, signal, async () => ({
    status: 'PROVED',
    ...(preview.instances && { instances: preview.instances }),
    certificate: await certify(spec, preview.diagram, document, files, lean, signal),
  }));
}

export function isDesignAsset(asset) {
  return typeof asset === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(asset);
}

export async function replayDesign(record, lean = 'lean') {
  if (
    !['hdl-design/1', 'hdl-design/2', designFormat].includes(record?.format) ||
    record.lean !== '4.8.0'
  )
    throw Error('Expected hdl-design/1, hdl-design/2 or hdl-design/3');
  const { spec, diagram, binding } = record;
  const { document } = binding;
  if (sha(JSON.stringify({ spec, document })) !== binding.options)
    throw Error('Design options changed');
  if (document !== null) {
    const note =
      record.format !== 'hdl-design/1' &&
      isDesignAsset(document?.asset) &&
      Object.keys(document).length === 1;
    const saved =
      typeof document?.id === 'string' &&
      /^[a-f0-9-]{36}$/.test(document.id) &&
      Number.isSafeInteger(document.revision) &&
      document.revision >= 1 &&
      Object.keys(document).length === 2;
    if (!note && !saved) throw Error('Invalid revision');
  }
  if ((diagram === null) !== (spec.mode === 'ir') || (document && !diagram))
    throw Error('Invalid diagram scope');
  const { files } = prepareDesign(spec, diagram === null ? undefined : diagram);
  for (const [file, text] of Object.entries(files))
    if (binding.hashes[file] !== sha(text)) throw Error('Design binding changed: ' + file);
  const fresh = await certify(spec, diagram, document, files, lean, undefined, record);
  if (!isDeepStrictEqual(fresh, record)) throw Error('Proof record differs from replay');
  return fresh;
}
