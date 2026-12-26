import { sequentialInterface } from '../logic/sequential.js';
import { compareLogic } from './index.js';
import { compareCones } from './sequential-cones.js';

// Compare the entire combinational cut, including unobservable next state.
// This is a sufficient condition under the identity state relation. An unequal
// cut is not by itself evidence of distinguishable external traces.
export function compareSequentialCuts(left, right, { byOutput = false } = {}) {
  const a = sequentialInterface(left),
    b = sequentialInterface(right);
  const mismatch = (reason) => ({ status: 'UNSUPPORTED', reason, checked: 0 });
  if (
    left.clock.name !== right.clock.name ||
    left.clock.edge !== right.clock.edge ||
    left.reset.name !== right.reset.name ||
    left.reset.active !== right.reset.active ||
    left.reset.kind !== right.reset.kind
  )
    return mismatch('CONTROL_MISMATCH');
  if (
    left.portOrder.length !== right.portOrder.length ||
    left.portOrder.some((name, i) => name !== right.portOrder[i])
  )
    return mismatch('PORT_ORDER_MISMATCH');
  const target = new Map(right.registers.map((r) => [r.name, r.reset]));
  if (
    a.state.length !== b.state.length ||
    left.registers.some((r) => target.get(r.name) !== r.reset)
  )
    return mismatch('STATE_MISMATCH');
  // D port labels are local implementation details. Pick the same fresh
  // name for each paired register in both graphs, without changing nodes.
  const used = new Set();
  for (const { logic } of [left, right]) {
    for (const p of logic.ports) used.add(p.name);
    for (const n of logic.nodes) used.add(n.id);
  }
  const next = new Map();
  let i = 0;
  for (const name of a.state.toSorted()) {
    let id;
    do id = '$next' + i++;
    while (used.has(id));
    next.set(name, id);
  }
  function cut({ registers, logic }) {
    const aliases = new Map(registers.map((r) => [r.next, next.get(r.name)]));
    return {
      ...logic,
      ports: logic.ports.map((p) =>
        aliases.has(p.name) ? { ...p, name: aliases.get(p.name) } : p,
      ),
    };
  }
  const l = cut(left),
    r = cut(right);
  let result = compareLogic(l, r);
  if (byOutput && result.status === 'UNKNOWN' && result.reason === 'BUDGET_EXCEEDED')
    result = compareCones(l, r);
  return { ...result, stateDrivers: Object.fromEntries(next) };
}
