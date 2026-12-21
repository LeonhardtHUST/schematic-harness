# Candidate schematic only. Symbol verification pending.
# Schemdraw 0.23 SVG backend. Coordinates reflect the saved canvas.
from xml.etree import ElementTree
from schemdraw.backends import svg
from schemdraw.types import BBox

svg.config.text = 'text'
width, height = 472.5, 333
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

fig.poly([[255.5,-131],[210.5,-131]], closed=False, capstyle='butt', joinstyle='miter', color="#08796b", fill="none", lw=2, zorder=1)
fig.poly([[165.5,-131],[210.5,-131]], closed=False, capstyle='butt', joinstyle='miter', color="#08796b", fill="none", lw=2, zorder=1)
fig.poly([[375.5,-117],[439.5,-117],[439.5,-245],[375.5,-245]], closed=False, capstyle='butt', joinstyle='miter', color="#08796b", fill="none", lw=2, zorder=1)
fig.poly([[210.5,-131],[210.5,-245],[255.5,-245]], closed=False, capstyle='butt', joinstyle='miter', color="#08796b", fill="none", lw=2, zorder=1)
fig.poly([[277.5,-81],[353.5,-117],[277.5,-153],[277.5,-81]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="#ffffff", lw=2, zorder=1)
label(288.5, 103, "+", 16, "#16384b", 0)
label(288.5, 131, "−", 16, "#16384b", 0)
fig.poly([[277.5,-103],[255.5,-103]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((255.5, -103), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
fig.poly([[277.5,-131],[255.5,-131]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((255.5, -131), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
fig.poly([[353.5,-117],[375.5,-117]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((375.5, -117), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
fig.poly([[315.5,-99],[315.5,-57]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((315.5, -57), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
fig.poly([[315.5,-135],[315.5,-177]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((315.5, -177), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
fig.poly([[77.5,-121],[133.5,-121],[133.5,-141],[77.5,-141],[77.5,-121]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="#ffffff", lw=2, zorder=1)
fig.poly([[77.5,-131],[45.5,-131]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((45.5, -131), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
fig.poly([[133.5,-131],[165.5,-131]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((165.5, -131), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
fig.poly([[343.5,-255],[287.5,-255],[287.5,-235],[343.5,-235],[343.5,-255]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="#ffffff", lw=2, zorder=1)
fig.poly([[343.5,-245],[375.5,-245]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((375.5, -245), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
fig.poly([[287.5,-245],[255.5,-245]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((255.5, -245), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
fig.circle((210.5, -131), 3, color="none", fill="#072e34", lw=2, zorder=1)
fig.circle((210.5, -131), 5, color="none", fill="#08796b", lw=2, zorder=1)
label(357.5, 87, "U1", 17, "#16384b", 0)
label(93.5, 106.5, "RIN", 17, "#16384b", 0)
label(102.5, 155, "10 kΩ", 16, "#16384b", 0)
label(298.5, 220.5, "RF", 17, "#16384b", 0)
label(312.5, 269, "20 kΩ", 16, "#16384b", 0)
label(255.5, 85, "GND", 14, "#08796b", 0)
label(255.5, 149, "FB", 14, "#08796b", 0)
label(375.5, 135, "VOUT", 14, "#08796b", 0)
label(315.5, 39, "VCC", 14, "#08796b", 0)
label(315.5, 195, "VEE", 14, "#08796b", 0)
label(45.5, 149, "VIN", 14, "#08796b", 0)
label(236.25, 316, "Draft: symbols pending verification", 12, "#935418", 0)

root = fig.getsvg()
root.set('width', f'{width}px')
root.set('height', f'{height}px')
ElementTree.ElementTree(root).write('diagram.svg', encoding='utf-8')
