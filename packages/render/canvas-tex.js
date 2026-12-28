import { text } from './escape.js';

// XeLaTeX treats Ω as a font glyph. Keep all labels in the same text font,
// including literal TeX metacharacters and paired carets.
const literal = (s) =>
  text(s)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\\{}$&#%_^~]/g, (ch) => '\\char' + ch.codePointAt(0) + '{}');

function number(n) {
  if (!Number.isFinite(n)) throw new Error('Invalid canvas coordinate');
  return Number(n.toFixed(4));
}

function color(hex) {
  if (hex === 'none') return hex;
  if (typeof hex !== 'string' || !/^#[a-f0-9]{6}$/i.test(hex))
    throw new Error('Invalid canvas color');
  return 'ink' + hex.slice(1);
}

export function canvasTex({ width, height, items }) {
  // CSS pixels to PostScript points, uniformly reduced for TeX's dimension limit.
  const scale = Math.min(0.75, 15000 / Math.max(width, height));
  const length = (px) => number(number(px) * scale) + 'bp';
  const point = ([x, y]) => '(' + length(x) + ',' + length(-number(y)) + ')';
  const colors = new Set(
    items.flatMap((item) => (item.kind === 'text' ? [item.fill] : [item.fill, item.stroke])),
  );
  colors.delete('none');
  const lines = [
    '% Candidate schematic. Compile with XeLaTeX and JetBrains Maple Mono.',
    '\\documentclass[border=0pt]{standalone}',
    '\\usepackage{circuitikz}',
    '\\usepackage{iftex}',
    '\\ifPDFTeX',
    '\\usepackage[T1]{fontenc}',
    '\\DeclareUnicodeCharacter{03A9}{\\ensuremath{\\Omega}}',
    '\\DeclareUnicodeCharacter{03BC}{\\textmu}',
    '\\DeclareUnicodeCharacter{2212}{\\ensuremath{-}}',
    ...(items.some((item) => item.kind === 'text' && item.text.includes('∞'))
      ? ['\\DeclareUnicodeCharacter{221E}{\\ensuremath{\\infty}}']
      : []),
    ...(items.some((item) => item.kind === 'text' && item.text.includes('≥'))
      ? ['\\DeclareUnicodeCharacter{2265}{\\ensuremath{\\geq}}']
      : []),
    '\\else',
    '\\usepackage{fontspec}',
    '\\setmonofont{JetBrains Maple Mono}',
    '\\fi',
    ...Array.from(colors, (hex) => '\\definecolor{' + color(hex) + '}{HTML}{' + hex.slice(1) + '}'),
    '\\begin{document}',
    '\\begin{circuitikz}',
    '\\path[use as bounding box] (0,0) rectangle ' + point([width, height]) + ';',
  ];
  for (const item of items) {
    if (item.kind === 'text') {
      const size = length(item.size);
      // The font's ascent and descent are 1020 and 300 per 1000 units.
      // Fixed metrics match SVG central baselines even on descender-free labels.
      const style = [
        'inner sep=0pt',
        'outer sep=0pt',
        'anchor=center',
        'rotate=' + -number(item.angle ?? 0),
        'text=' + color(item.fill),
        'font=\\ttfamily\\fontsize{' + size + '}{' + size + '}\\selectfont',
        'text height=' + length(item.size * 1.02),
        'text depth=' + length(item.size * 0.3),
      ];
      lines.push(
        '\\node[' +
          style.join(',') +
          '] at ' +
          point([item.x, item.y]) +
          ' {' +
          literal(item.text) +
          '};',
      );
      continue;
    }
    const style = [
      'draw=' + color(item.stroke),
      'fill=' + color(item.fill),
      'line width=' + length(item.width ?? 0),
    ];
    let shape;
    if (item.kind === 'circle') {
      shape = point([item.x, item.y]) + ' circle[radius=' + length(item.r) + ']';
    } else {
      const points = item.points.map(point);
      if (item.closed === true) {
        if (points[0] === points.at(-1)) points.pop();
        points.push('cycle');
      }
      shape = points.join(' -- ');
    }
    lines.push('\\path[' + style.join(',') + '] ' + shape + ';');
  }
  return [...lines, '\\end{circuitikz}', '\\end{document}', ''].join('\n');
}
