// Google Material Design 1, https://m1.material.io/style/color.html
// Keys are the shared canvas's native paint values, including Host legends.
const roles = {
  '#24455a': 'symbol',
  '#253447': 'symbol',
  '#08796b': 'wire',
  '#072e34': 'junction',
  '#16384b': 'text',
  '#526174': 'muted',
  '#935418': 'warning',
  '#b45309': 'warning',
};
const palettes = {
  classic: null,
  blue: {
    symbol: '#0d47a1',
    wire: '#00695c',
    junction: '#004d40',
    text: '#212121',
    muted: '#455a64',
    warning: '#b71c1c',
  },
  indigo: {
    symbol: '#4a148c',
    wire: '#283593',
    junction: '#1a237e',
    text: '#263238',
    muted: '#455a64',
    warning: '#bf360c',
  },
  black: null,
};
export const colorSchemes = Object.freeze(Object.keys(palettes));

function paint(value, scheme) {
  if (!colorSchemes.includes(scheme)) throw new TypeError('Unknown diagram color scheme');
  if (scheme === 'black' && /^#[0-9a-f]{6}$/i.test(value) && value.toLowerCase() !== '#ffffff')
    return '#000000';
  return palettes[scheme]?.[roles[value]] ?? value;
}

export function colorSvg(svg, scheme = 'classic') {
  if (scheme === 'classic') return svg;
  // Match only paint attributes inside generated tags, never user label text.
  return svg.replace(/<[a-zA-Z][^>]*>/g, (tag) =>
    tag.replace(
      / (fill|stroke)="(#[\da-f]{6})"/gi,
      (_, attr, value) => ' ' + attr + '="' + paint(value, scheme) + '"',
    ),
  );
}

export function colorDrawing(drawing, scheme = 'classic') {
  if (scheme === 'classic') return drawing;
  for (const item of drawing.items) {
    item.fill = paint(item.fill, scheme);
    if (item.stroke) item.stroke = paint(item.stroke, scheme);
  }
  return drawing;
}
