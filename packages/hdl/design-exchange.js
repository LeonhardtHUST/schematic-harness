import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import Ajv from 'ajv/dist/2020.js';
import { assertSafeData, uniqueIds } from '../core/data.js';
import { parseUniqueJson } from '../core/json-text.js';
import { createOperations } from '../protocol/operations.js';

const schema = JSON.parse(
  readFileSync(new URL('../../examples/design-exchange/logical.schema.json', import.meta.url)),
);
const ajv = new Ajv({ ownProperties: true });
const validate = ajv.compile(schema);
const identity = ajv.compile({ $defs: schema.$defs, $ref: '#/$defs/identity' });

function requireValid(check, value) {
  assertSafeData(value);
  if (!check(value)) throw Error(ajv.errorsText(check.errors));
}

export function decodeJson(bytes) {
  return parseUniqueJson(new TextDecoder('utf-8', { fatal: true }).decode(bytes), 1_000_000);
}

export function fileReference(file, bytes) {
  return {
    file,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    bytes: Buffer.byteLength(bytes),
  };
}

function bind(rows, key, expected) {
  uniqueIds(rows, key);
  const map = new Map(rows.map((row) => [row[key], row]));
  if (
    map.size !== rows.length ||
    map.size !== expected.length ||
    !expected.every((x) => map.has(x))
  )
    throw Error('Expected a unique binding for each ' + key);
  return map;
}

function netKind(contract, name) {
  if (contract.ground === name) return 'ground';
  if (contract.power === name) return 'power';
  if (contract.inputs.includes(name)) return 'input';
  if (contract.outputs.includes(name)) return 'output';
  return 'internal';
}

// The exchange profile needs explicit connectivity. General schematic
// observations can be partial or merge same-name labels within one sheet.
function observedPins(ir, nets) {
  const remaining = new Set(nets.keys());
  const pins = new Map();
  for (const wire of ir.observations.wires) {
    const labels = wire.net_labels;
    if (labels?.length !== 1 || !remaining.delete(labels[0]) || !wire.pins?.length)
      throw Error('Expected one complete, labelled wire per net: ' + wire.id);
    for (const pin of wire.pins) {
      if (pins.has(pin)) throw Error('Repeated observed pin: ' + pin);
      pins.set(pin, labels[0]);
    }
  }
  if (remaining.size) throw Error('Missing observed wire: ' + remaining.values().next().value);
  return pins;
}

// The author supplies durable IDs. A new name, page or board position is
// never evidence that two components belong to the same package.
export async function projectLogical(files) {
  const ir = decodeJson(files['input.ir.json']);
  const contract = decodeJson(files['interface.json']);
  const ids = decodeJson(files['identity.json']);
  requireValid(identity, ids);
  const ref = (name) => fileReference(name, files[name]);
  const source = {
    ir: ref('input.ir.json'),
    interface: ref('interface.json'),
    identity: ref('identity.json'),
  };
  if (
    ir.document_id !== ids.designId ||
    source.ir.sha256 !== ids.irSha256 ||
    source.interface.sha256 !== ids.interfaceSha256
  )
    throw Error('Stale design, IR or interface identity');
  if (
    ir.ir_version !== 'schematic-ir/1.0' ||
    ir.read_status !== 'born-digital' ||
    Object.hasOwn(ir, 'revision_state') ||
    Object.keys(contract.outputAliases ?? {}).length
  )
    throw Error('Expected born-digital schematic-ir/1.0 with direct output names');

  // Use the workbench entry point, including its provenance, topology,
  // pin-map, shared-supply and grounded-unused-unit checks.
  const result = await createOperations({}).operate({
    action: 'verilog',
    ir,
    options: { contract, style: 'assign' },
  });
  if (!result.ok) throw Error(result.error.code + ' ' + result.error.message);
  const { origins } = result.data;
  const chips = new Map(ir.components.map((c) => [c.id, c]));
  bind(ids.packages, 'componentId', [...chips.keys()]);
  const nets = bind(ids.nets, 'name', Object.keys(ir.nets));
  const observed = observedPins(ir, nets);
  const terminals = [];
  const packages = ids.packages.map(({ hiddenSupplyPins, ...pkg }) => {
    const chip = chips.get(pkg.componentId);
    if (chip.device_kind !== 'logic_gate_ic' || !chip.package_units)
      throw Error('A physical logic package is required');
    function terminal(pinNumber, unitId, role, net, unused) {
      const pin = chip.id + '.' + pinNumber;
      if (observed.get(pin) !== net) throw Error('Missing or conflicting observed pin: ' + pin);
      observed.delete(pin);
      terminals.push({
        id: pkg.id + '.' + pinNumber,
        packageId: pkg.id,
        pinNumber,
        unitId,
        role,
        netId: nets.get(net).id,
        intent: role === 'Y' && unused ? 'unusedOutput' : 'connected',
        visibility: hiddenSupplyPins.includes(pinNumber) ? 'hidden' : 'unspecified',
      });
    }
    const units = Object.keys(chip.package_units)
      .sort()
      .map((name) => {
        const key = chip.id + '.' + name;
        const id = pkg.id + '.' + name;
        const unused = contract.unused.includes(key);
        for (const [role, pin] of Object.entries(origins[key].pins))
          terminal(pin, id, role, chip.terminals[pin], unused);
        return { id, name, unused };
      });
    for (const [pin, net] of Object.entries(chip.power_unit_connections))
      terminal(pin, null, net === contract.ground ? 'GND' : 'VCC', net, false);
    return { ...pkg, partNumber: chip.value, units };
  });
  if (observed.size) throw Error('Unexpected observed pin: ' + observed.keys().next().value);
  uniqueIds(terminals, 'terminal');
  const { projectId, designId, revision } = ids;
  const logical = {
    schemaVersion: 'design-logical/1.0',
    projectId,
    designId,
    revision,
    source,
    packages,
    terminals,
    nets: ids.nets.map(({ id, name }) => ({ id, name, kind: netKind(contract, name) })),
    proofs: [],
  };
  requireValid(validate, logical);
  return { logical, ir, contract, exported: result.data };
}

export function checkLogical(value, expected) {
  requireValid(validate, value);
  assert.deepStrictEqual(
    value,
    expected,
    'Logical projection or evidence differs from the bound inputs',
  );
}
