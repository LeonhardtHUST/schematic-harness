import { emitVerilog } from '../hdl/index.js';

// Diagnostic metadata is data only. In particular, never open a Yosys src path.
export function locateDifferences(logic, outputs, origins = {}) {
  const generated = emitVerilog(logic);
  const drivers = new Map(
    logic.ports.filter((p) => p.direction === 'output').map((p) => [p.name, p.source]),
  );
  const locations = Object.fromEntries(
    outputs.map((output) => {
      const driver = drivers.get(output);
      if (!driver) throw new Error('unknown output ' + output);
      const node = generated.nodes[driver] ?? generated.ports[driver];
      return [
        output,
        {
          driver,
          outputLine: generated.ports[output].driverLine,
          sourceLine: node.line,
          ...(Object.hasOwn(origins, driver) ? { origin: origins[driver] } : {}),
        },
      ];
    }),
  );
  return { source: generated.source, locations };
}
