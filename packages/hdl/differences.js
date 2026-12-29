import { evaluateLogic } from '../logic/index.js';

// Check an entire input assignment before using it to identify a changed
// pin. The browser repeats this check with its locally reconstructed gates.
export function reproduces(
  left,
  right,
  { inputs, differentOutputs, left: expected, right: observed },
) {
  const a = evaluateLogic(left, inputs);
  const b = evaluateLogic(right, inputs);
  const names = Object.keys(a);
  const different = names.filter((k) => a[k] !== b[k]).sort();
  return (
    different.length > 0 &&
    JSON.stringify(different) === JSON.stringify(differentOutputs) &&
    [b, expected, observed].every((row) => Object.keys(row).length === names.length) &&
    names.every((k) => a[k] === expected[k] && b[k] === observed[k] && Object.hasOwn(b, k))
  );
}

function locations(exported, reference, names) {
  const drivers = new Map(
    exported.logic.ports
      .filter((p) => p.direction === 'output')
      .map((p) => [exported.ports[p.name].name, p]),
  );
  return names.map((output) => {
    const { name, source: driver } = drivers.get(output);
    return {
      output,
      driver,
      outputLine: exported.ports[name].driverLine,
      driverLine: exported.nodes[driver].line,
      ...exported.origins[driver],
      reference: reference.origins[output].assignment,
    };
  });
}

// Restrict input-pin attribution to one changed operand in otherwise identical
// named gate graphs. A different decomposition only supports output tracing.
function changedPin(exported, left, right, inputs) {
  if (left.nodes.length !== right.nodes.length) return;
  const ports = new Map(left.ports.map((p) => [p.name, p.source]));
  if (right.ports.some((p) => ports.get(p.name) !== p.source)) return;
  const expected = new Map(left.nodes.map((n) => [n.id, n]));
  let diff;
  for (const gate of right.nodes) {
    const before = expected.get(gate.id);
    if (before?.op !== gate.op) return;
    for (const [index, source] of gate.args.entries()) {
      if (source === before.args[index]) continue;
      if (diff) return;
      diff = { name: gate.id, index, source, reference: before.args[index] };
    }
  }
  if (!diff) return;
  const entry = Object.entries(exported.nodes).find(([, node]) => node.name === diff.name);
  if (!entry) return;
  const [id, node] = entry;
  const origin = exported.origins[id];
  const pin = origin.pins?.[diff.index ? 'B' : 'A'];
  if (!pin || node.args[diff.index] !== diff.source) return;
  // Observe the two input wires in the same row without creating a new port
  // name or changing the logic. The source of an output is not a gate input.
  const probe = (logic, source) => {
    const port = logic.ports.find((p) => p.direction === 'output');
    const ports = logic.ports.map((p) => (p === port ? { ...p, source } : p));
    return evaluateLogic({ ...logic, ports }, inputs)[port.name];
  };
  const before = probe(left, diff.reference);
  const after = probe(right, diff.source);
  if (before === after) return;
  return {
    component: origin.component,
    pin,
    driver: id,
    driverLine: node.line,
    net: origin.inputNets[diff.index],
    expected: { signal: diff.reference, value: before },
    observed: { signal: diff.source, value: after },
  };
}

export function traceDifference(exported, parsed, actual, { inputs, differentOutputs }) {
  const changedInput = changedPin(exported, parsed.logic, actual, inputs);
  return {
    locations: locations(exported, parsed, differentOutputs),
    ...(changedInput && { changedInput }),
  };
}
