import { fuseAndNot } from './fusion.js';
import { lowerXor } from './lower-xor.js';
import { topologicalNodes, validateLogicIR } from './index.js';

// Shared with the file reader and Lean's bounded lists of moves and dead IDs.
export const scheduleLimit = 4096;
export const identifierLimit = 128;
export const sourceLimit = 1024 * 1024;
export const witnessLimit = 8 * sourceLimit;
export const witnessTokens = 500_000;

export class ScheduleBudgetError extends RangeError {}

// Check repeated references, not just unique declarations. A tiny alias may
// expand into a long name at every operand. Bound the entire cut before any
// structured clone, fresh-name generation, HDL emission or serialization.
// Call only on validated IR. The scalar parser and topologicalNodes validate it.
export function checkScheduleBudget(ir, readback = false) {
  const limit = readback ? identifierLimit + 17 : identifierLimit;
  const encoder = new TextEncoder();
  function size(id) {
    if (id.length <= limit) {
      const bytes = encoder.encode(id).length;
      if (bytes <= limit) return bytes;
    }
    throw new ScheduleBudgetError('Schedule identifier too long');
  }
  if (ir.ports.length > scheduleLimit || ir.nodes.length > scheduleLimit)
    throw new ScheduleBudgetError('Schedule port or instruction budget exceeded');
  let instructions = ir.nodes.length;
  let bytes = size(ir.module);
  for (const p of ir.ports) bytes += size(p.name) + (p.direction === 'output' ? size(p.source) : 0);
  for (const { id, args, op } of ir.nodes) {
    const dst = size(id);
    const inputs = args.reduce((n, arg) => n + size(arg), 0);
    bytes += dst + inputs;
    if (!readback && op === 'xor') {
      // Four NANDs replace one XOR. Each input occurs twice. Three fresh
      // names occur seven times in all, with suffixes up to "_nand1_8192".
      instructions += 3;
      bytes += inputs + 7 * (dst + 11);
    }
  }
  if (instructions > scheduleLimit)
    throw new ScheduleBudgetError('Schedule NAND expansion budget exceeded');
  // Allow another 6 bytes per occurrence on readback for identifier escaping
  // and collisions with generated names. The source-side limit also bounds
  // the total bytes cloned by both optimization passes.
  if (bytes > (readback ? 512 : 256) * 1024)
    throw new ScheduleBudgetError('Schedule expanded identifier bytes exceeded');
}

// Record each adjacent transposition by its zero-based left index in the
// current schedule. Limit materialized inversions even for reverse order.
export function planSwaps(from, to) {
  if (from.length > scheduleLimit || to.length > scheduleLimit)
    throw new ScheduleBudgetError('Schedule instruction budget exceeded');
  const current = from.slice();
  const position = new Map(current.map(({ id }, i) => [id, i]));
  if (position.size !== from.length || to.length !== from.length)
    throw Error('Invalid schedule size');
  const moves = [];
  for (const [k, { id, op, args }] of to.entries()) {
    const index = position.get(id);
    if (index === undefined || index < k) throw Error('Not a permutation');
    const node = current[index];
    if (
      op !== node.op ||
      args.length !== node.args.length ||
      args.some((v, n) => v !== node.args[n])
    )
      throw Error('Instruction changed');
    for (let i = index; i > k; i--) {
      const other = current[i - 1];
      if (args.includes(other.id) || other.args.includes(id)) throw Error('Dependent instructions');
      if (moves.length === scheduleLimit)
        throw new ScheduleBudgetError('Schedule swap budget exceeded');
      moves.push(i - 1);
      current[i] = other;
      position.set(other.id, i);
    }
    current[k] = node;
    position.set(id, k);
  }
  return moves;
}

export function optimizeLogic(ir) {
  const nodes = topologicalNodes(ir);
  checkScheduleBudget(ir);
  const original = structuredClone({ ...ir, nodes });
  const fusion = fuseAndNot(original);
  const pre = planSwaps(original.nodes, fusion.source.nodes);
  const lowering = lowerXor(fusion.target);
  const mid = planSwaps(fusion.target.nodes, lowering.source.nodes);
  return { original, fusion, lowering, pre, mid };
}

// The emitter may rename internal wires and omit dead logic. Recover the
// original names before scheduling. Move omitted gates to a suffix in their
// original order so the final proof can discharge erasure separately.
export function emissionSchedule(target, emitted, readback) {
  validateLogicIR(target);
  validateLogicIR(readback);
  if (emitted.omittedNodeIds.length > scheduleLimit || target.nodes.length > scheduleLimit)
    throw new ScheduleBudgetError('Schedule dead instruction budget exceeded');
  checkScheduleBudget(readback, true);
  const names = Object.entries(emitted.nodes).map(([id, { name }]) => [id, name]);
  const fromHDL = new Map(names.map(([id, name]) => [name, id]));
  const restore = (name) => fromHDL.get(name) ?? name;
  if (
    readback.module !== target.module ||
    fromHDL.size !== names.length ||
    names.length !== readback.nodes.length ||
    readback.ports.length !== target.ports.length ||
    readback.ports.some(({ name, direction, source }, i) => {
      const p = target.ports[i];
      return name !== p.name || direction !== p.direction || restore(source) !== p.source;
    })
  )
    throw Error('Readback interface changed');
  const restored = readback.nodes.map(({ id, op, args }) => ({
    id: fromHDL.get(id),
    op,
    args: args.map(restore),
  }));
  const omitted = new Set(emitted.omittedNodeIds);
  const dead = [];
  for (const [i, node] of target.nodes.entries())
    if (omitted.has(node.id)) {
      dead.push(i);
      restored.push(node);
    }
  return { names, readback, dead, post: planSwaps(target.nodes, restored) };
}
