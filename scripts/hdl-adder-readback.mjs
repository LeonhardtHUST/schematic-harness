// A one-snapshot comparison for the public three-package adder. The input
// is a saved Connect report, never an editor session or an EPRJ file.
import assert from 'node:assert/strict';
import { lstatSync, readFileSync } from 'node:fs';
import { decodeJson, fileReference, projectLogical } from '../packages/hdl/design-exchange.js';

const anchor = '013f4c45ebaad3d9b0147ce0a7271a1080bc6ed2fa44cd0dc518c25827a92951';
const read = (name) =>
  readFileSync(new URL('../examples/design-exchange/adder/' + name, import.meta.url));
const nonempty = (v) => typeof v === 'string' && !!v.trim();

async function original() {
  const bytes = read('logical.json');
  assert.equal(fileReference('logical.json', bytes).sha256, anchor);
  const { logical } = await projectLogical(
    Object.fromEntries(
      ['input.ir.json', 'interface.json', 'identity.json'].map((name) => [name, read(name)]),
    ),
  );
  assert.deepEqual(decodeJson(bytes), logical);
  return logical;
}

// This fixture has one declared pad per signal or supply pin. Do not
// generalize it to NC policies, automatic names or multi-pad terminals.
function packages(rows) {
  assert.ok(Array.isArray(rows) && rows.length === 42);
  const byOwner = new Map();
  for (const row of rows) {
    const { owner, origin, pin, pads, schematicNet } = row;
    const id = [
      row.uid,
      row.channel,
      origin.page,
      origin.instancePath,
      origin.component,
      row.device,
      row.footprint,
      origin.symbol,
      origin.partId,
      row.designator,
    ];
    assert.ok([owner, origin.pinId, schematicNet, ...id].every(nonempty), 'missing identity');
    assert.ok(
      row.compared === true &&
        row.state === 'named' &&
        row.automatic === false &&
        row.addIntoBom === 'yes',
      'expected a fitted, named pin',
    );
    assert.ok(
      typeof pin === 'string' &&
        /^(?:[1-9]|1[0-4])$/.test(pin) &&
        [origin.number, origin.originalNumber, origin.effectiveNumber].every((n) => pin === n),
      'pin number changed',
    );
    assert.ok(Array.isArray(pads) && pads.length === 1);
    const [{ padId, claims }] = pads;
    assert.ok(nonempty(padId) && Array.isArray(claims) && claims.length === 1, 'ambiguous pad');
    const [claim] = claims;
    assert.ok(
      claim.declared === true && pin === claim.pin && padId === claim.padId,
      'undeclared pad',
    );
    assert.ok(nonempty(claim.key), 'expected a PAD_NET key string');
    assert.deepEqual(decodeJson(Buffer.from(claim.key)), ['PAD_NET', owner, pin, padId]);
    assert.equal(claim.net, schematicNet, 'pad disagrees with schematic');
    if (!byOwner.has(owner))
      byOwner.set(owner, { id, pins: new Map(), pads: new Set(), symbols: new Set() });
    const part = byOwner.get(owner);
    assert.deepEqual(part.id, id, 'owner spans multiple instances');
    assert.ok(
      !part.pins.has(pin) && !part.pads.has(padId) && !part.symbols.has(origin.pinId),
      'repeated pin or pad',
    );
    part.pins.set(pin, row);
    part.pads.add(padId);
    part.symbols.add(origin.pinId);
  }
  assert.equal(byOwner.size, 3);
  const parts = [...byOwner.values()];
  for (const part of parts) assert.equal(part.pins.size, 14);
  for (const key of ['uid', 'channel', 'designator'])
    assert.equal(new Set(rows.map((r) => r[key])).size, 3, 'ambiguous ' + key);
  assert.equal(
    new Set(rows.map(({ origin: r }) => JSON.stringify([r.instancePath, r.component]))).size,
    3,
  );
  return parts;
}

// Compare the equivalence relation, ignoring the order and spelling of
// both package and net labels. No selected mapping survives this snapshot.
function compare({ terminals, packages, nets }, parts) {
  const candidates = [];
  const distances = [];
  for (const a of parts)
    for (const b of parts) {
      if (a === b) continue;
      const order = [a, b, parts.find((p) => p !== a && p !== b)];
      const byId = new Map(packages.map((pkg, i) => [pkg.id, order[i]]));
      const rows = terminals.map((t) => byId.get(t.packageId).pins.get(t.pinNumber));
      let differences = 0;
      for (const [i, t] of terminals.entries())
        for (let j = 0; j < i; j++)
          if ((t.netId === terminals[j].netId) !== (rows[i].schematicNet === rows[j].schematicNet))
            differences++;
      distances.push(differences);
      if (!differences) candidates.push(rows);
    }
  const pairs = (terminals.length * (terminals.length - 1)) / 2;
  const result = {
    pairs,
    differences: distances.sort((x, y) => x - y),
    matches: candidates.length,
  };
  if (candidates.length !== 1) return result;
  const [rows] = candidates;
  const labels = [];
  const groups = Object.fromEntries(nets.map((net) => [net.name, []]));
  for (const [i, t] of terminals.entries()) {
    const row = rows[i];
    const pkg = packages.find((p) => p.id === t.packageId);
    const name = nets.find((n) => n.id === t.netId).name;
    const unit = pkg.units.findIndex((u) => u.id === t.unitId);
    const pin = unit < 0 ? t.role : String(unit + 1) + t.role;
    const location = pkg.componentId + '.' + t.pinNumber;
    groups[name].push(location);
    if (row.schematicNet !== name || row.designator !== pkg.componentId || row.name !== pin)
      labels.push(location);
  }
  return { ...result, labels, groups };
}

export async function compareAdder(bytes, reportSha256, inputSha256) {
  assert.equal(fileReference('report', bytes).sha256, reportSha256, 'report bytes changed');
  const report = decodeJson(bytes);
  const { sourceScope, pinMap, schematicNetlist } = report;
  assert.ok(
    typeof inputSha256 === 'string' &&
      /^[a-f0-9]{64}$/.test(inputSha256) &&
      report.inputSha256 === inputSha256 &&
      pinMap.scope.inputSha256 === inputSha256,
    'source digest changed',
  );
  assert.ok(
    pinMap.schema === 1 &&
      report.format === 'eprj3' &&
      sourceScope.format === report.format &&
      pinMap.scope.format === report.format &&
      nonempty(report.pcb) &&
      sourceScope.pcb === report.pcb &&
      pinMap.scope.pcb === report.pcb &&
      sourceScope.revision === 'saved' &&
      pinMap.scope.revision === 'saved' &&
      pinMap.scope.variant === 'basis',
    'wrong scope',
  );
  assert.ok(
    [
      pinMap.pins,
      pinMap.pads,
      pinMap.compared,
      pinMap.mappedPads,
      pinMap.counts.named,
      schematicNetlist.pins,
    ].every((v) => v === 42) &&
      ['automatic', 'explicitNc', 'unassigned', 'conflict', 'unresolved', 'excluded'].every(
        (k) => pinMap.counts[k] === 0,
      ) &&
      pinMap.ncLimitations === 0 &&
      pinMap.ncConflicts === 0 &&
      Array.isArray(pinMap.unmappedPads) &&
      pinMap.unmappedPads.length === 0,
    'incomplete report',
  );
  assert.ok(
    [report.status, pinMap.status, pinMap.scope.board, pinMap.scope.schematic].every(nonempty) &&
      Array.isArray(schematicNetlist.issues),
    'missing host scope or verdict',
  );
  const actual = packages(pinMap.rows);
  const logical = await original();
  return {
    logicalSha256: anchor,
    reportSha256,
    declaredInputSha256: inputSha256,
    hostStatus: report.status,
    pinMapStatus: pinMap.status,
    issues: schematicNetlist.issues.length,
    publishable: false,
    partition: compare(logical, actual),
  };
}

if (import.meta.main) {
  try {
    const [file, report, input] = process.argv.slice(2);
    assert.ok(
      process.argv.length === 5 && lstatSync(file).isFile(),
      'expected a saved report and two digests',
    );
    const result = await compareAdder(readFileSync(file), report, input);
    console.log(JSON.stringify(result, null, 2));
    if (result.partition.matches !== 1 || result.partition.labels.length) process.exitCode = 2;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
