import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderSchematic } from '../packages/render/index.js';
import { snapshot, drawing, scene } from '../packages/editor/draw.js';
import { prepare } from '../packages/editor/model.js';
const read = (name, file) =>
  readFileSync(new URL('../docs/evidence/automatic/' + name + '/' + file, import.meta.url), 'utf8');
const project = (name) => prepare({ ir: JSON.parse(read(name, 'input.ir.json')) });

for (const name of ['rc', 'opamp', 'noninverting', 'chip', 'pullups']) {
  test(name + ' canvas geometry matches the sources used for actual rendering', () => {
    const p = project(name);
    const svg = snapshot(prepare(p));
    assert.equal(svg, read(name, 'web.svg'));
    for (const backend of ['svg', 'circuitikz', 'schemdraw']) {
      const result = renderSchematic(p.ir, { backend });
      assert.equal(result.report.layout, 'editor-canvas');
      assert.equal(result.svg, svg);
      if (backend !== 'svg') assert.equal(result.source, read(name, 'diagram.' + result.format));
    }
  });
}
test('chip labels clear the adjacent pin dots and use separate text sizes', () => {
  const items = drawing(project('chip')).items;
  const labels = items.filter((i) => i.kind === 'text');
  const match = (text) => labels.find((i) => i.text === text);
  assert.deepEqual(
    ['U1', 'SN74HC00N', 'Y1', '14'].map((text) => match(text).size),
    [17, 16, 14, 13],
  );
  for (const label of labels.filter((l) => l.fill === '#08796b')) {
    for (const pin of items.filter((i) => i.kind === 'circle')) {
      assert.ok(
        Math.abs(label.x - pin.x) > label.text.length * label.size * 0.31 + pin.r + 1 ||
          Math.abs(label.y - pin.y) > label.size / 2 + pin.r + 1,
        label.text,
      );
    }
  }
  assert.equal(match('1').y, match('14').y);
  assert.ok(match('7').y > match('1').y);
});
test('manual labels, junctions and bends survive serialization without changing the IR', () => {
  const p = project('opamp');
  assert.equal(scene(p).routes.length, 4);
  for (const backend of ['circuitikz', 'schemdraw']) {
    const layout = structuredClone(p.layout);
    const render = () => renderSchematic(p.ir, { layout, backend });
    const a = render();
    layout.parts[0].labels = { ref: { x: 55, y: -90 } };
    const b = render();
    assert.notEqual(a.source, b.source);
    layout.wires.find((w) => w.bends.length).bends[0].x += 45;
    const c = render();
    assert.notEqual(b.source, c.source);
    assert.equal(a.report.topology_fingerprint, c.report.topology_fingerprint);
    assert.equal(c.svg, snapshot(prepare({ ir: p.ir, layout })));
  }
});
test('layout cannot forge connections or bypass strict presets', () => {
  const { ir, layout } = project('rc');
  const before = renderSchematic(ir, { layout, backend: 'schemdraw' });
  layout.wires.push({ a: layout.wires[0].a, b: layout.wires[1].a, bends: [] });
  assert.equal(renderSchematic(ir, { layout, backend: 'schemdraw' }).source, before.source);
  assert.throws(
    () => renderSchematic(ir, { layout, preset: 'gbt-strict', backend: 'circuitikz' }),
    { code: 'SYMBOL_UNVERIFIED' },
  );
});
