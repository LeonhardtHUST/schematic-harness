# Candidate schematic only. Symbol verification pending.
# Schemdraw 0.23 SVG backend. Coordinates reflect the saved canvas.
from xml.etree import ElementTree
from schemdraw.backends import svg
from schemdraw.types import BBox

svg.config.text = 'text'
width, height = 585, 382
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

fig.poly([[52,-135],[52,-65],[212,-65]], closed=False, capstyle='butt', joinstyle='miter', color="#08796b", fill="none", lw=2, zorder=1)
fig.poly([[332,-65],[492,-65],[492,-135]], closed=False, capstyle='butt', joinstyle='miter', color="#08796b", fill="none", lw=2, zorder=1)
fig.poly([[52,-255],[52,-325],[492,-325],[492,-255]], closed=False, capstyle='butt', joinstyle='miter', color="#08796b", fill="none", lw=2, zorder=1)
fig.circle((52, -195), 20, color="#24455a", fill="#ffffff", lw=2, zorder=1)
fig.poly([[52,-167],[52,-175]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.poly([[52,-215],[52,-223]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.poly([[52,-175],[52,-215]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.poly([[63,-158],[63,-168]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.poly([[68,-163],[58,-163]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.poly([[68,-227],[58,-227]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.poly([[52,-167],[52,-135]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((52, -135), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
fig.poly([[52,-223],[52,-255]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((52, -255), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
fig.poly([[244,-55],[300,-55],[300,-75],[244,-75]], closed=True, capstyle='butt', joinstyle='miter', color="#24455a", fill="#ffffff", lw=2, zorder=1)
fig.poly([[244,-65],[212,-65]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((212, -65), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
fig.poly([[300,-65],[332,-65]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((332, -65), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
fig.poly([[492,-167],[492,-190]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.poly([[507,-190],[477,-190]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.poly([[477,-200],[507,-200]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.poly([[492,-200],[492,-223]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.poly([[492,-167],[492,-135]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((492, -135), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
fig.poly([[492,-223],[492,-255]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((492, -255), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(89, 184, "V1", 17, "#16384b", 0)
label(93, 206, "5 V", 16, "#16384b", 0)
label(255, 40.5, "R1", 17, "#16384b", 0)
label(264, 89, "1 kΩ", 16, "#16384b", 0)
label(524, 184, "C1", 17, "#16384b", 0)
label(533, 206, "1 µF", 16, "#16384b", 0)
label(75.5, 135, "VIN", 14, "#08796b", 0)
label(75.5, 255, "GND", 14, "#08796b", 0)
label(332, 83, "VOUT", 14, "#08796b", 0)
label(292.5, 365, "Draft: symbols pending verification", 12, "#935418", 0)

root = fig.getsvg()
root.set('width', f'{width}px')
root.set('height', f'{height}px')
ElementTree.ElementTree(root).write('diagram.svg', encoding='utf-8')
