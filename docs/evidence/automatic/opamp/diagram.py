# Candidate schematic only. Symbol verification pending.
# Schemdraw 0.23 SVG backend. Coordinates reflect the saved canvas.
from xml.etree import ElementTree
from schemdraw.backends import svg
from schemdraw.types import BBox

svg.config.text = 'text'
width, height = 462.5, 341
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

fig.poly([[381.5,-117],[429.5,-117],[429.5,-253],[381.5,-253]], closed=False, capstyle='butt', joinstyle='miter', color="#08796b", fill="none", lw=2, zorder=1)
fig.poly([[261.5,-131],[213.5,-131]], closed=False, capstyle='butt', joinstyle='miter', color="#08796b", fill="none", lw=2, zorder=1)
fig.poly([[165.5,-131],[213.5,-131]], closed=False, capstyle='butt', joinstyle='miter', color="#08796b", fill="none", lw=2, zorder=1)
fig.poly([[213.5,-131],[213.5,-253],[261.5,-253]], closed=False, capstyle='butt', joinstyle='miter', color="#08796b", fill="none", lw=2, zorder=1)
fig.poly([[283.5,-81],[359.5,-81],[359.5,-153],[283.5,-153]], closed=True, capstyle='butt', joinstyle='miter', color="#24455a", fill="#ffffff", lw=2, zorder=1)
label(294.5, 103, "+", 16, "#16384b", 0)
label(294.5, 131, "−", 16, "#16384b", 0)
fig.poly([[309.5,-93],[323.356,-101],[309.5,-109]], closed=True, capstyle='butt', joinstyle='miter', color="#24455a", fill="#ffffff", lw=2, zorder=1)
label(337.5, 101, "∞", 22, "#16384b", 0)
fig.poly([[283.5,-103],[261.5,-103]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((261.5, -103), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
fig.poly([[283.5,-131],[261.5,-131]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((261.5, -131), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
fig.poly([[359.5,-117],[381.5,-117]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((381.5, -117), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
fig.poly([[321.5,-81],[321.5,-57]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((321.5, -57), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
fig.poly([[321.5,-153],[321.5,-177]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((321.5, -177), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
fig.poly([[77.5,-121],[133.5,-121],[133.5,-141],[77.5,-141]], closed=True, capstyle='butt', joinstyle='miter', color="#24455a", fill="#ffffff", lw=2, zorder=1)
fig.poly([[77.5,-131],[45.5,-131]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((45.5, -131), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
fig.poly([[133.5,-131],[165.5,-131]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((165.5, -131), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
fig.poly([[349.5,-263],[293.5,-263],[293.5,-243],[349.5,-243]], closed=True, capstyle='butt', joinstyle='miter', color="#24455a", fill="#ffffff", lw=2, zorder=1)
fig.poly([[349.5,-253],[381.5,-253]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((381.5, -253), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
fig.poly([[293.5,-253],[261.5,-253]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((261.5, -253), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
fig.circle((213.5, -131), 3, color="none", fill="#072e34", lw=2, zorder=1)
fig.circle((213.5, -131), 5, color="none", fill="#08796b", lw=2, zorder=1)
label(294.5, 66.5, "U1", 17, "#16384b", 0)
label(93.5, 106.5, "RIN", 17, "#16384b", 0)
label(102.5, 155, "10 kΩ", 16, "#16384b", 0)
label(304.5, 228.5, "RF", 17, "#16384b", 0)
label(318.5, 277, "20 kΩ", 16, "#16384b", 0)
label(261.5, 85, "GND", 14, "#08796b", 0)
label(261.5, 149, "FB", 14, "#08796b", 0)
label(381.5, 135, "VOUT", 14, "#08796b", 0)
label(321.5, 39, "VCC", 14, "#08796b", 0)
label(321.5, 195, "VEE", 14, "#08796b", 0)
label(45.5, 149, "VIN", 14, "#08796b", 0)
label(231.25, 324, "Draft: symbols pending verification", 12, "#935418", 0)

root = fig.getsvg()
root.set('width', f'{width}px')
root.set('height', f'{height}px')
ElementTree.ElementTree(root).write('diagram.svg', encoding='utf-8')
