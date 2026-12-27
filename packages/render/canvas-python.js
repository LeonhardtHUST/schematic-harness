// Only compiler-owned geometry and literal text enter the Python source.
function number(value) {
  if (!Number.isFinite(value)) throw new TypeError('Invalid canvas coordinate');
  return value;
}
function color(value) {
  if (!/^(?:#[0-9a-f]{6}|#[0-9a-f]{3}|none|white|black)$/i.test(value))
    throw new TypeError('Invalid canvas color');
  return JSON.stringify(String(value));
}
function command(item) {
  const fill = color(item.fill);
  if (item.kind === 'text') {
    const text = JSON.stringify(String(item.text));
    return `label(${number(item.x)}, ${number(item.y)}, ${text}, ${number(item.size)}, ${fill}, ${number(item.angle ?? 0)})`;
  }
  const style = `color=${color(item.stroke)}, fill=${fill}, lw=${number(item.width)}, zorder=1`;
  if (item.kind === 'circle')
    return `fig.circle((${number(item.x)}, ${-number(item.y)}), ${number(item.r)}, ${style})`;
  if (item.kind !== 'path') throw new TypeError('Unknown canvas primitive');
  const points = item.points.map(([x, y]) => [number(x), -number(y)]);
  const closed = item.closed === true;
  if (closed && points[0][0] === points.at(-1)[0] && points[0][1] === points.at(-1)[1])
    points.pop();
  return `fig.poly(${JSON.stringify(points)}, closed=${closed ? 'True' : 'False'}, capstyle='butt', joinstyle='miter', ${style})`;
}
export function canvasPython({ width, height, items }) {
  return `# Candidate schematic only. Symbol verification pending.
# Schemdraw 0.23 SVG backend. Coordinates reflect the saved canvas.
from xml.etree import ElementTree
from schemdraw.backends import svg
from schemdraw.types import BBox

svg.config.text = 'text'
width, height = ${number(width)}, ${number(height)}
fig = svg.Figure(BBox(0, -height, width, 0), inches_per_unit=1/svg.PT_PER_IN,
                 margin=-svg.LINE_WIDTH/svg.PT_PER_IN)

def label(x, y, value, size, color, angle):
    # Use a fixed glyph for layout to bypass math parsing of user text.
    fig.text('X', x, -y, fontsize=size, color=color, rotation=-angle,
             fontfamily='JetBrains Maple Mono', zorder=1)
    node = fig.svgelements[-1][1]
    node[:] = []
    node.set('y', str(y))
    node.set('dominant-baseline', 'central')
    node.text = value

${items.map(command).join('\n')}

root = fig.getsvg()
root.set('width', f'{width}px')
root.set('height', f'{height}px')
ElementTree.ElementTree(root).write('diagram.svg', encoding='utf-8')
`;
}
