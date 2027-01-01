// These fixtures are local test data. The interface and injected faults
// below are fixed independently of the exported port order and node IDs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { logicWires } from '../../../packages/editor/model.js';
import { importVerilog } from '../../../packages/hdl/import.js';
import { atInterface } from '../../../packages/hdl/interface.js';
import { pinTable } from '../../../packages/hdl/pin-table.js';
import { candidate } from '../../../packages/hdl/proof.js';
import { createOperations } from '../../../packages/protocol/operations.js';

const dir = new URL('../../../docs/evidence/hdl/scaled/', import.meta.url);
export const text = (file) => readFileSync(new URL(file, dir), 'utf8');
const shapes = {
  pinch72: [72, 0],
  pinch96: [96, 0],
  arbiter: [8, 4],
  arbiter15: [15, 2],
  arbiter16: [16, 2],
  arbiter32: [32, 1],
  busy96: [96, 0],
  parity96: [96, 0],
  enable96: [96, 0],
};
export const examples = Object.keys(shapes);
export const parityExamples = ['parity96', 'enable96'];
export const wideExamples = ['arbiter32', 'busy96', ...parityExamples];
export const verifiedFile = (name) =>
  name + (name === 'arbiter16' ? '.split' : '.spec') + '.proof.json';

// One mutation per enable branch. Each can affect only the second idle bit.
export function idleFault(files, enabled) {
  const spec = files['reference.v'];
  const changed = enabled ? spec.replace(' & ~R31;', ';') : spec.replace('I1 = E1 & ', 'I1 = ');
  assert.notEqual(spec, changed);
  return candidate(files['actual.v'], JSON.parse(files['candidate.json']).diagram, changed);
}

export async function specimen(name) {
  assert.ok(examples.includes(name));
  const source = text(name + '.v');
  const spec = text(name + '.spec.v');
  const [width, banks] = shapes[name];
  const last = width * (banks || 1) - 1;
  const grant = `G${last} = E${banks - 1} &`;
  const busy = name === 'busy96';
  const parity = parityExamples.includes(name);
  const enabled = name === 'enable96';
  const broken = enabled
    ? spec.replace('(X94 & X95)', 'X94')
    : parity
      ? spec.replace('~(lower ^ upper)', '~(lower ^ upper ^ X95)')
      : busy
        ? spec.replace('idle = low & ~X95;', 'idle = low;')
        : banks
          ? spec.replace(`${grant} ~R${width * (banks - 1)} &`, grant)
          : spec.replace(`Y${last} = X${last} ? ~X0`, `Y${last} = X${last} ? X0`);
  assert.notEqual(spec, broken);
  const { ir, contract } = importVerilog(source, 'gates');
  async function render() {
    const { data } = await createOperations({}).operate({
      action: 'verilog',
      ir,
      options: { style: 'structural', contract },
    });
    return {
      source: data.source,
      diagram: atInterface(data),
      physical: pinTable(ir, contract, data.ports),
    };
  }
  const actual = await render();
  const index = busy || parity ? ir.components.length - 1 : 0;
  const gate = ir.components[index];
  assert.equal(
    gate.terminals.A,
    enabled ? 'X95' : parity ? 'odd' : busy ? 'busy' : banks ? 'R0' : 'X0',
  );
  gate.terminals.A = busy || parity ? 'X0' : banks ? 'R' + (banks === 1 ? 1 : width) : 'X44';
  ir.observations.wires = logicWires(ir.components);
  const rewired = await render();
  const expected = structuredClone(actual.physical);
  expected[8 + 5 * index][1] = gate.terminals.A;
  assert.deepEqual(rewired.physical, expected);
  return {
    width,
    banks,
    files: candidate(actual.source, actual.diagram, spec),
    physical: actual.physical,
    wrongSpec: candidate(actual.source, actual.diagram, broken),
    rewired,
    wrongOutput: enabled ? 'enabled' : parity ? 'even' : busy ? 'idle' : (banks ? 'G' : 'Y') + last,
  };
}
