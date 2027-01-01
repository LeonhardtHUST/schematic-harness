import { dirname, join } from 'node:path';
import { parseArgs, isDeepStrictEqual } from 'node:util';
import { parseUniqueJson } from '../../../packages/core/json-text.js';
import { parseParameters } from '../../../packages/hdl/parameters.js';
import { sharedSourceHints } from '../../../packages/hdl/design.js';
import { readSequentialHierarchy } from '../../../packages/hdl/sequential-hierarchy.js';
import { readSequential } from '../../../packages/hdl/sequential.js';
import {
  checkSequentialDiagram,
  sequentialWireHints,
} from '../../../packages/hdl/sequential-diagram.js';
import { load, prepare as temporal } from '../temporal-json/candidate.mjs';

// Do not replace any supplied file by a fresh serialization. Lean reads the
// original text after preflight, including whitespace and key order.
export function prepare(files, top, param = []) {
  const hierarchical = Object.hasOwn(files, 'instances.json');
  const drawing = Object.hasOwn(files, 'diagram.json');
  if (!hierarchical && !drawing) throw Error('Expected instances or diagram');
  const source = files['source.sv'];
  const parameters = parseParameters(param);
  const hints = sharedSourceHints(source, top, parameters);
  const parsed = hierarchical
    ? readSequentialHierarchy(source, { top, parameters })
    : readSequential(source, { vector: true, parameters });
  const { summary } = temporal(files['sequential.json'], files['parameters.json']);
  if (!summary.vector || top !== summary.module || parsed.ir.core.logic.module !== top)
    throw Error('Expected a vector IR with the requested module');
  if (!isDeepStrictEqual(summary.parameters, { ...parsed.parameters }))
    throw Error('Parameters differ from source');
  const instances = hierarchical ? parseUniqueJson(files['instances.json']) : [];
  if (hierarchical && !isDeepStrictEqual(instances, parsed.instances))
    throw Error('Instance bindings differ from source');
  const ir = parseUniqueJson(files['sequential.json']);
  const sheet = drawing ? parseUniqueJson(files['diagram.json']) : null;
  if (drawing) checkSequentialDiagram(ir, sheet);
  const wires = drawing ? sequentialWireHints(ir) : undefined;
  const paths = instances.map((i) => i.path);
  const sourceRecord = {
    ...summary,
    overrides: hints.overrides,
    tokens: hints.tokens.length,
    clock: ir.core.clock,
    reset: ir.core.reset,
  };
  if (hierarchical) {
    delete sourceRecord.vector;
    sourceRecord.paths = paths;
  }
  return {
    files,
    hints: JSON.stringify(hints),
    wires,
    temporal: summary,
    source: sourceRecord,
    diagram: sheet && {
      module: sheet.document_id,
      registers: summary.registers,
      components: sheet.components.length,
    },
    summary: {
      module: top,
      parameters: summary.parameters,
      paths,
      registers: summary.registers,
      components: sheet?.components.length ?? 0,
    },
  };
}

export function input(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      check: { type: 'string' },
      ir: { type: 'string' },
      instances: { type: 'string' },
      diagram: { type: 'string' },
      param: { type: 'string', multiple: true },
    },
  });
  if (
    !values.check ||
    !values.ir ||
    positionals.length !== 1 ||
    !(values.instances || values.diagram)
  )
    throw Error(
      'Use --check FILE.sv TOP --ir FILE [--instances FILE] [--diagram FILE] [--param W=2]',
    );
  return prepare(
    {
      'source.sv': load(values.check),
      'sequential.json': load(values.ir),
      'parameters.json': load(join(dirname(values.ir), 'parameters.json')),
      ...(values.instances && { 'instances.json': load(values.instances) }),
      ...(values.diagram && { 'diagram.json': load(values.diagram) }),
    },
    positionals[0],
    values.param,
  );
}
