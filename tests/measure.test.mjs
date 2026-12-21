import test from 'node:test';
import assert from 'node:assert/strict';
import { measure, metrics } from '../scripts/measure-routing.mjs';
import { readFileSync } from 'node:fs';
const trace = (net, ...pts) => ({ net, route: pts.map(([x, y]) => ({ x, y })) });
test('deduplicates collinear points and same-net shared trunks without hiding bends', () => {
  const r = metrics([
    trace('A', [0, 0], [3, 0], [5, 0], [5, 5]),
    trace('A', [1, 0], [3, 0]),
    trace('B', [3, -2], [3, 0], [3, 2]),
    trace('A', [2, -1], [2, 3]),
  ]);
  assert.deepEqual(r.details.crossings, [{ nets: ['A', 'B'], x: 3, y: 0 }]);
  assert.equal(r.contacts, 0);
  assert.equal(r.length, 20);
  assert.equal(r.uniqueLength, 18);
  assert.equal(r.bends, 1);
  assert.equal(r.overlaps, 0);
});
test('detects shorted parallel sections and endpoint touches separately from interior crossings', () => {
  const r = metrics([
    trace('A', [0, 0], [8, 0]),
    trace('B', [3, 0], [6, 0]),
    trace('C', [8, 0], [8, 5]),
    trace('D', [0, 0], [-5, 0]),
  ]);
  assert.deepEqual(r.details.overlaps, [{ nets: ['A', 'B'], axis: 'x', v: 0, lo: 3, hi: 6 }]);
  assert.equal(r.crossings, 0);
  assert.equal(r.contacts, 2);
});
test('classifies wire to unrelated body boxes once across bends, excludes grazing the perimeter', () => {
  const a = trace('A', [0, 0], [5, 0], [5, -20]);
  a.ends = ['U1'];
  const r = metrics(
    [a],
    [
      { id: 'U1', left: 1, right: 2, top: -1, bottom: 1 },
      { id: 'U2', left: 2, right: 10, top: -5, bottom: 5 },
      { id: 'U3', left: 2, right: 5, top: -20, bottom: -7 },
    ],
  );
  assert.deepEqual(r.details.penetrations, [{ wire: 0, net: 'A', id: 'U2' }]);
  assert.equal(r.ownPenetrations, 1);
});
test('rejects missing or malformed geometry and project wrappers', async () => {
  assert.throws(() => metrics([trace('A', [0, 0], [1, 2])]), /orthogonal/);
  assert.throws(() => metrics([trace('A')]), /unresolved/);
  await assert.rejects(measure('.', { components: [], layout: {} }), /bare IR/);
});
test('previously verified 14-pin chip has three independent same-bank links', async () => {
  const ir = JSON.parse(readFileSync('docs/evidence/automatic/chip/input.ir.json'));
  const r = await measure('.', ir);
  assert.deepEqual(r, await measure('.', ir));
  assert.equal(r.length, 366);
  assert.equal(r.bends, 6);
  for (const name of ['crossings', 'contacts', 'overlaps', 'penetrations', 'ownPenetrations'])
    assert.equal(r[name], 0);
});
