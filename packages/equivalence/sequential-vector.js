import { compareSequentialCuts } from './sequential.js';
import { bitLabel, runVectorTrace, validateSequentialVector } from '../logic/sequential-vector.js';

// Check the packed interface first: a scalar 'x_3' and a packed 'x[3:3]'
// are not interchangeable even when their scalar spellings agree.
export function compareSequentialVectors(left, right, trace) {
  validateSequentialVector(left);
  validateSequentialVector(right);
  for (const field of ['ports', 'state']) {
    if (
      left[field].length !== right[field].length ||
      left[field].some((b, i) => {
        const other = right[field][i];
        return ['name', 'left', 'right', 'direction'].some((k) => other[k] !== b[k]);
      })
    )
      return { status: 'UNSUPPORTED', checked: 0, reason: 'PACKED_INTERFACE_MISMATCH' };
  }
  const comparison = compareSequentialCuts(left.core, right.core, { byOutput: true });
  if (comparison.status === 'FAIL') {
    const names = new Map();
    let offset = 0;
    for (const bus of left.state)
      for (const bit of bus.bits) {
        const q = left.core.registers[offset++].name;
        names.set(comparison.stateDrivers[q], bitLabel(bus, bit));
      }
    for (const bus of left.ports)
      for (const bit of bus.bits) names.set(bit.name, bitLabel(bus, bit));
    comparison.differentBits = comparison.counterexample.differentOutputs.map((key) =>
      names.get(key),
    );
  }
  if (trace === undefined || comparison.reason === 'CONTROL_MISMATCH') return comparison;
  const a = runVectorTrace(left, trace);
  const b = runVectorTrace(right, trace);
  // The cut can differ on unreachable states. A concrete trace is a separate
  // witness and never upgrades an UNKNOWN/UNSUPPORTED cut result to PASS.
  for (const [index, row] of a.entries()) {
    const differences = [];
    for (const group of ['state', 'outputs']) {
      const buses =
        group === 'state' ? left.state : left.ports.filter((p) => p.direction === 'output');
      for (const bus of buses) {
        const x = String(row[group][bus.name]);
        const y = String(b[index][group][bus.name]);
        for (const [i, bit] of bus.bits.entries())
          if (x[i] !== y[i])
            differences.push({
              group,
              signal: bitLabel(bus, bit),
              left: Number(x[i]),
              right: Number(y[i]),
            });
      }
    }
    if (differences.length) {
      if (comparison.status === 'PASS') throw Error('trace disagrees with verified scalar cut');
      return {
        ...comparison,
        status: 'FAIL',
        trace: { index, event: trace.events[index], differences },
      };
    }
  }
  return { ...comparison, trace: { checked: a.length } };
}
