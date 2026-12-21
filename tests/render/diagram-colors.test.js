import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { renderSchematic } from '../../packages/render/index.js';
import { colorSvg } from '../../packages/core/diagram-colors.js';

const ir = JSON.parse(
  readFileSync(
    new URL('../../spec/dsh-schematic-spec/examples/rc-verified.ir.json', import.meta.url),
  ),
);
const render = (colorScheme = 'classic', backend = 'svg') =>
  renderSchematic(ir, { colorScheme, backend });

test('diagram palettes change only paint and preserve production masks', () => {
  const original = render().svg;
  const black = render('black').svg;
  assert.equal(render('classic').svg, original);
  assert.match(black, /#000000/);
  assert.match(black, /(?:white|#ffffff)/);
  for (const [, paint] of black.matchAll(/ (?:stroke|fill)="([^"]+)"/g))
    assert.ok(['white', '#ffffff', '#000000', 'none'].includes(paint), paint);
  for (const [scheme, symbol, wire] of [
    ['blue', '#0d47a1', '#00695c'],
    ['indigo', '#4a148c', '#283593'],
  ]) {
    const svg = render(scheme).svg;
    assert.ok(svg.includes(symbol) && svg.includes(wire));
    assert.equal(colorSvg(svg, 'black'), black);
  }
  assert.throws(() => render('unknown'), /color scheme/);
  assert.equal(
    colorSvg('<text fill="#935418">#935418</text>', 'black'),
    '<text fill="#000000">#935418</text>',
  );
});

test('generated source follows diagram colors', () => {
  for (const backend of ['schemdraw', 'circuitikz']) {
    assert.match(render('blue', backend).source, /0d47a1/);
    const { source } = render('black', backend);
    assert.match(source, /000000/);
    assert.doesNotMatch(source, /24455a|08796b|935418|16384b/);
  }
});
