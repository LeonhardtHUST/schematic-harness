import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileReference } from '../../packages/hdl/design-exchange.js';
import { compareAdder } from '../../scripts/hdl-adder-readback.mjs';

// Build a synthetic consumer report. No editor files or library IDs.
const s0 = JSON.parse(
  readFileSync(new URL('../../examples/design-exchange/adder/logical.json', import.meta.url)),
);
const input = 'a'.repeat(64);
const scope = { format: 'eprj3', pcb: 'pcb-1', revision: 'saved' };

function snapshot() {
  const rows = s0.terminals.map(({ packageId, pinNumber: pin, netId, unitId, role }) => {
    const { componentId } = s0.packages.find((p) => p.id === packageId);
    const owner = 'board-' + componentId,
      padId = 'pad-' + pin;
    const net = s0.nets.find((n) => n.id === netId).name;
    const claim = {
      key: JSON.stringify(['PAD_NET', owner, pin, padId]),
      padId,
      pin,
      net,
      declared: true,
    };
    return {
      owner,
      pin,
      designator: componentId,
      uid: componentId,
      channel: 'c-' + componentId,
      device: 'nand',
      footprint: 'dip',
      compared: true,
      state: 'named',
      automatic: false,
      addIntoBom: 'yes',
      name: unitId ? String('ABCD'.indexOf(unitId.at(-1)) + 1) + role : role,
      origin: {
        page: 'page',
        instancePath: 'path',
        component: componentId,
        pinId: 'id-' + pin,
        symbol: 'sym',
        partId: 'part',
        number: pin,
        effectiveNumber: pin,
        originalNumber: pin,
      },
      schematicNet: net,
      pads: [{ padId, claims: [claim] }],
    };
  });
  return {
    ...scope,
    inputSha256: input,
    status: 'failed',
    sourceScope: scope,
    schematicNetlist: { pins: 42, issues: [{ property: 'DeviceName' }] },
    pinMap: {
      schema: 1,
      scope: { ...scope, inputSha256: input, variant: 'basis', board: 'board', schematic: 'sch' },
      status: 'review',
      pins: 42,
      pads: 42,
      compared: 42,
      mappedPads: 42,
      counts: {
        named: 42,
        automatic: 0,
        explicitNc: 0,
        unassigned: 0,
        conflict: 0,
        unresolved: 0,
        excluded: 0,
      },
      ncLimitations: 0,
      ncConflicts: 0,
      unmappedPads: [],
      rows: rows.reverse(),
    },
  };
}
function check(report, expected, source = input) {
  const bytes = Buffer.from(JSON.stringify(report));
  return compareAdder(bytes, expected ?? fileReference('sample', bytes).sha256, source);
}

test('the saved adder snapshot has exactly one partition match, without promoting the host verdict', async () => {
  const report = snapshot();
  const { partition, hostStatus, pinMapStatus, publishable } = await check(report);
  assert.deepEqual([hostStatus, pinMapStatus, publishable], ['failed', 'review', false]);
  assert.equal(partition.pairs, 861);
  assert.deepEqual(partition.differences, [0, 16, 92, 92, 92, 92]);
  assert.equal(partition.matches, 1);
  assert.deepEqual(partition.labels, []);
  assert.equal(Object.keys(partition.groups).length, 17);
  const { SUM, COUT, NC1, NC2, NC3, GND, VCC } = partition.groups;
  assert.deepEqual(
    [SUM, COUT, NC1, NC2, NC3],
    [['U2.11'], ['U3.3'], ['U3.6'], ['U3.8'], ['U3.11']],
  );
  assert.equal(GND.length, 9);
  assert.equal(VCC.length, 3);
  // Renaming a singleton changes the label, never its identity or partition.
  const pin = report.pinMap.rows.find((r) => r.schematicNet === 'SUM');
  pin.pads[0].claims[0].net = pin.schematicNet = 'S';
  assert.deepEqual((await check(report)).partition.labels, ['U2.11']);
});

test('rewiring even with fresh digests and consistent pad claims changes the partition', async () => {
  for (const [pin, net] of [
    ['2', 'NAB'],
    ['11', 'NC1'],
    ['4', 'VCC'],
    ['7', 'NXC'],
  ]) {
    const report = snapshot();
    const row = report.pinMap.rows.find((r) => r.designator === 'U3' && r.pin === pin);
    row.pads[0].claims[0].net = row.schematicNet = net;
    assert.equal((await check(report)).partition.matches, 0);
  }
});

test('reject stale source scope, incomplete origins, ambiguous owners and inconsistent PAD_NET chains', async () => {
  await assert.rejects(check(snapshot(), '0'.repeat(64)), /report bytes/);
  await assert.rejects(check(snapshot(), undefined, 'b'.repeat(64)), /source digest/);
  for (const change of [
    (p) => (p.scope.inputSha256 = 'b'.repeat(64)),
    (p) => (p.scope.pcb = 'another-board'),
    (p) => (p.scope.revision = 'unsaved'),
    (p) => p.rows.pop(),
    (p) => (p.unmappedPads = { length: 0, 0: { id: 'extra' } }),
    (p) => p.unmappedPads.push({ id: 'extra' }),
    (p) => (p.counts.unresolved = 1),
    (p) => (p.ncConflicts = 1),
    (p) => (p.ncLimitations = 1),
    (p) => {
      const claim = p.rows[0].pads[0].claims[0];
      claim.key = Array.from(Buffer.from(claim.key), (x) => x + 256);
    },
    (p) => (p.rows[0].origin.effectiveNumber = '3'),
    (p) => (p.rows[0].origin.component = p.rows.at(-1).origin.component),
    (p) => (p.rows[0].origin.pinId = p.rows[1].origin.pinId),
    (p) => (p.rows[0].automatic = true),
    (p) => p.rows[0].pads.push(p.rows[1].pads[0]),
    (p) => (p.rows[0].pads[0].claims[0].net = 'other'),
    (p) => (p.rows[0].pads[0].claims[0].key = p.rows[1].pads[0].claims[0].key),
    (p) => (p.rows[0].pads[0].claims[0].declared = false),
    (p) => (p.rows[0] = p.rows[1]),
  ]) {
    const report = snapshot();
    change(report.pinMap);
    await assert.rejects(check(report), assert.AssertionError);
  }
});
