// Development-only SAT fallback. compareLogic and the workbench never import this module.
import childProcess from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseUniqueJson } from '../core/json-text.js';
import { emitVerilog } from '../hdl/index.js';
import { evaluateLogic } from '../logic/index.js';
import { compareLogic } from './index.js';

const script = `read_verilog -noautowire miter.v
hierarchy -check -top miter
flatten
check -assert
sat -prove diff 0 -show-inputs -timeout 30 -dump_json witness.json
`;

function miter(left, right, inputs, outputs) {
  // All interpolated identifiers are generated locally. Original names, paths,
  // source snippets and origin metadata never enter the SAT tool's directory.
  const ins = inputs.map((_, i) => 'i' + i);
  const outs = outputs.map((_, i) => 'o' + i);
  function module(ir, name) {
    const ids = new Map(inputs.map((id, i) => [id, ins[i]]));
    ir.nodes.forEach(({ id }, i) => ids.set(id, 'n' + i));
    const pins = new Map(ir.ports.map((p) => [p.name, p]));
    const ports = [
      ...ins.map((name) => ({ name, direction: 'input', width: 1 })),
      ...outputs.map((id, i) => ({
        name: outs[i],
        direction: 'output',
        width: 1,
        source: ids.get(pins.get(id).source),
      })),
    ];
    const nodes = ir.nodes.map(({ id, op, args }) => ({
      id: ids.get(id),
      op,
      args: args.map((a) => ids.get(a)),
    }));
    return emitVerilog({ ir_version: ir.ir_version, module: name, ports, nodes }).source;
  }
  const lines = [
    module(left, 'lhs'),
    module(right, 'rhs'),
    'module miter(' + [...ins.map((n) => 'input wire ' + n), 'output wire diff'].join(', ') + ');',
  ];
  for (const side of ['lhs', 'rhs']) {
    const signals = outs.map((n) => side + '_' + n);
    lines.push('wire ' + signals.join(', ') + ';');
    const connections = [
      ...ins.map((n) => '.' + n + '(' + n + ')'),
      ...outs.map((n, i) => '.' + n + '(' + signals[i] + ')'),
    ];
    lines.push(side + ' u_' + side + '(' + connections.join(', ') + ');');
  }
  const differences = outs.map((n) => 'lhs_' + n + ' ^ rhs_' + n);
  lines.push('assign diff = |{' + differences.join(', ') + '};', 'endmodule', '');
  return lines.join('\n');
}

export function replayWitness(left, right, inputs) {
  const a = evaluateLogic(left, inputs);
  const b = evaluateLogic(right, inputs);
  const names = Object.keys(a).sort();
  if (names.length !== Object.keys(b).length || !names.every((k) => Object.hasOwn(b, k)))
    throw new Error('incompatible outputs');
  const differentOutputs = names.filter((k) => a[k] !== b[k]);
  if (!differentOutputs.length) throw new Error('inputs do not reproduce a difference');
  return { inputs, left: a, right: b, differentOutputs };
}

function decodeWitness(text, names) {
  const { signal } = parseUniqueJson(text);
  if (!Array.isArray(signal) || signal.length !== names.length)
    throw new Error('missing SAT inputs');
  const values = new Map(signal.map(({ name, wave }) => [name, wave]));
  return Object.fromEntries(
    names.map((name, i) => {
      const wave = values.get('i' + i);
      if (wave !== '04' && wave !== '14') throw new Error('invalid SAT bit');
      return [name, Number(wave[0])];
    }),
  );
}

const proved = 'SAT proof finished - no model found: SUCCESS!';
const disproved = 'SAT proof finished - model found: FAIL!';

function solve(left, right, inputs, artifacts) {
  const unknown = (reason) => ({ status: 'UNKNOWN', checked: 0, reason });
  const dir = mkdtempSync(join(tmpdir(), 'logic-sat-'));
  try {
    for (const [file, text] of Object.entries(artifacts))
      writeFileSync(join(dir, file), text, { flag: 'wx' });
    const run = childProcess.spawnSync(
      process.env.YOSYS || 'yowasp-yosys',
      ['-Q', '-s', 'check.ys'],
      {
        cwd: dir,
        encoding: 'utf8',
        timeout: 60_000,
        killSignal: 'SIGKILL',
        maxBuffer: 4 * 1024 * 1024,
      },
    );
    artifacts['yosys.log'] = [run.stdout, run.stderr, run.error?.message]
      .filter(Boolean)
      .join('\n');
    if (run.error?.code === 'ETIMEDOUT') return unknown('YOSYS_TIMEOUT');
    if (run.error || run.signal || run.status !== 0) return unknown('YOSYS_ERROR');
    const lines = run.stdout.split(/\r?\n/);
    const verdicts = lines.filter((s) => s.startsWith('SAT proof finished'));
    if (/timeout|timed out/i.test(artifacts['yosys.log'])) return unknown('YOSYS_TIMEOUT');
    if (
      verdicts.length !== 1 ||
      !lines.some((s) => s.startsWith('Yosys 0.72 ')) ||
      !lines.some((s) => s.startsWith('End of script. Logfile hash:')) ||
      !lines.includes("Final proof equation: \\diff = 1'0") ||
      /ERROR:/i.test(artifacts['yosys.log'])
    )
      return unknown('UNRECOGNIZED_SAT_RESULT');
    const witnessFile = join(dir, 'witness.json');
    if (verdicts[0] === proved && !existsSync(witnessFile)) return { status: 'PASS', checked: 0 };
    if (verdicts[0] !== disproved) return unknown('UNRECOGNIZED_SAT_RESULT');
    try {
      artifacts['witness.json'] = readFileSync(witnessFile, 'utf8');
      const values = decodeWitness(artifacts['witness.json'], inputs);
      return { status: 'FAIL', checked: 1, counterexample: replayWitness(left, right, values) };
    } catch {
      return unknown('UNCONFIRMED_WITNESS');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Run only for a validated, interface-compatible pair exceeding the truth-table budget. */
export function compareWithSat(left, right, { enableSat = false } = {}) {
  const result = compareLogic(left, right);
  if (enableSat !== true || result.reason !== 'BUDGET_EXCEEDED' || result.side) return result;
  const names = (dir) =>
    left.ports
      .filter((p) => p.direction === dir)
      .map((p) => p.name)
      .sort();
  const inputs = names('input');
  const outputs = names('output');
  const artifacts = { 'miter.v': miter(left, right, inputs, outputs), 'check.ys': script };
  return {
    ...solve(left, right, inputs, artifacts),
    method: 'yosys-sat',
    inputs,
    outputs,
    artifacts,
  };
}
