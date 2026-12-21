import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { prepare, index } from '../packages/editor/model.js';
import { scene, snapshot } from '../packages/editor/draw.js';
import { renderSchematic } from '../packages/render/index.js';
import { measure } from '../scripts/measure-routing.mjs';
const file = (name, asset = 'input.ir.json') =>
  readFileSync(
    new URL('../docs/evidence/multistage/' + name + '/' + asset, import.meta.url),
    'utf8',
  );

function connected(project) {
  const nodes = index(project),
    links = new Map([...nodes.keys()].map((k) => [k, new Set()]));
  for (const { a, b } of project.layout.wires) {
    assert.equal(nodes.get(a).net, nodes.get(b).net);
    links.get(a).add(b);
    links.get(b).add(a);
  }
  const nets = Map.groupBy(nodes.values(), (n) => n.net);
  for (const group of nets.values()) {
    const seen = new Set([group[0].key]);
    for (const key of seen) for (const to of links.get(key)) seen.add(to);
    assert.equal(seen.size, group.length, group[0].net);
  }
}

for (const [name, length, bends, crossings] of [
  ['ina', 5524, 23, 4],
  ['lpf', 5854, 15, 4],
  ['adder', 4864, 32, 0],
]) {
  test(name + ' routes bare IR without dropping rail connections or merging networks', async () => {
    const ir = JSON.parse(file(name));
    assert.equal('layout' in ir, false);
    const p = prepare({ ir });
    assert.deepEqual(p.ir, JSON.parse(file(name)));
    assert.deepEqual(prepare(p), p);
    connected(p);
    const report = await measure('.', ir);
    assert.equal(report.uniqueLength, report.length);
    for (const key of ['overlaps', 'contacts', 'penetrations', 'ownPenetrations'])
      assert.equal(report[key], 0, key);
    assert.ok(report.length <= length && report.bends <= bends && report.crossings <= crossings);
    for (const point of report.details.crossings)
      assert.ok(point.nets.some((n) => n === 'VCC' || n === 'VEE'));
    const reordered = structuredClone(ir);
    reordered.components.reverse();
    const sortParts = (project) =>
      [...project.layout.parts].sort((a, b) => a.id.localeCompare(b.id));
    const reversed = prepare({ ir: reordered });
    assert.deepEqual(sortParts(p), sortParts(reversed));
    assert.deepEqual(scene(p).routes, scene(reversed).routes);
    assert.equal(snapshot(p), file(name, 'web.svg'));
    for (const backend of ['svg', 'circuitikz', 'schemdraw']) {
      const output = renderSchematic(ir, { backend });
      assert.equal(output.svg, file(name, 'web.svg'));
      if (backend !== 'svg') assert.equal(output.source, file(name, 'diagram.' + output.format));
    }
  });
}
test('full adder evaluates all eight inputs using actual package terminals', () => {
  const { components } = JSON.parse(file('adder'));
  for (let n = 0; n < 8; n++) {
    const bits = { A: n & 1, B: (n >> 1) & 1, CIN: n >> 2, GND: 0 };
    for (const c of components)
      for (const { A, B, Y } of Object.values(c.package_units)) {
        const [a, b, out] = [A, B, Y].map((k) => c.terminals[k]);
        assert.ok(a in bits && b in bits);
        bits[out] = 1 - (bits[a] & bits[b]);
      }
    assert.equal(bits.SUM + 2 * bits.COUT, bits.A + bits.B + bits.CIN);
  }
});
