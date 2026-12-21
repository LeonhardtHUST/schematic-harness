# Candidate schematic only. Symbol verification pending.
# Schemdraw 0.23 SVG backend. Coordinates reflect the saved canvas.
from xml.etree import ElementTree
from schemdraw.backends import svg
from schemdraw.types import BBox

svg.config.text = 'text'
width, height = 466, 379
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

fig.poly([[123,-130],[45,-130],[45,-156],[123,-156]], closed=False, capstyle='butt', joinstyle='miter', color="#08796b", fill="none", lw=2, zorder=1)
fig.poly([[123,-208],[33,-208],[33,-322],[433,-322],[433,-208],[343,-208]], closed=False, capstyle='butt', joinstyle='miter', color="#08796b", fill="none", lw=2, zorder=1)
fig.poly([[343,-234],[421,-234],[421,-130],[343,-130]], closed=False, capstyle='butt', joinstyle='miter', color="#08796b", fill="none", lw=2, zorder=1)
fig.poly([[155,-55],[311,-55],[311,-257],[155,-257],[155,-55]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="#ffffff", lw=2, zorder=1)
label(175, 78, "1", 13, "#16384b", 0)
fig.poly([[155,-78],[123,-78]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((123, -78), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(175, 104, "2", 13, "#16384b", 0)
fig.poly([[155,-104],[123,-104]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((123, -104), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(175, 130, "3", 13, "#16384b", 0)
fig.poly([[155,-130],[123,-130]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((123, -130), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(175, 156, "4", 13, "#16384b", 0)
fig.poly([[155,-156],[123,-156]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((123, -156), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(175, 182, "5", 13, "#16384b", 0)
fig.poly([[155,-182],[123,-182]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((123, -182), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(175, 208, "6", 13, "#16384b", 0)
fig.poly([[155,-208],[123,-208]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((123, -208), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(175, 234, "7", 13, "#16384b", 0)
fig.poly([[155,-234],[123,-234]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((123, -234), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(291, 234, "8", 13, "#16384b", 0)
fig.poly([[311,-234],[343,-234]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((343, -234), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(291, 208, "9", 13, "#16384b", 0)
fig.poly([[311,-208],[343,-208]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((343, -208), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(291, 182, "10", 13, "#16384b", 0)
fig.poly([[311,-182],[343,-182]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((343, -182), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(291, 156, "11", 13, "#16384b", 0)
fig.poly([[311,-156],[343,-156]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((343, -156), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(291, 130, "12", 13, "#16384b", 0)
fig.poly([[311,-130],[343,-130]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((343, -130), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(291, 104, "13", 13, "#16384b", 0)
fig.poly([[311,-104],[343,-104]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((343, -104), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(291, 78, "14", 13, "#16384b", 0)
fig.poly([[311,-78],[343,-78]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((343, -78), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(166, 40.5, "U1", 17, "#16384b", 0)
label(200, 271, "SN74HC00N", 16, "#16384b", 0)
label(95.5, 78, "IN_A", 14, "#08796b", 0)
label(95.5, 104, "IN_B", 14, "#08796b", 0)
label(95.5, 182, "IN_C", 14, "#08796b", 0)
label(99.5, 234, "GND", 14, "#08796b", 0)
label(370.5, 182, "IN_D", 14, "#08796b", 0)
label(366.5, 156, "OUT", 14, "#08796b", 0)
label(370.5, 104, "IN_E", 14, "#08796b", 0)
label(366.5, 78, "VCC", 14, "#08796b", 0)
label(90, 143, "Y1", 14, "#08796b", 0)
label(66, 221, "Y2", 14, "#08796b", 0)
label(376, 247, "Y3", 14, "#08796b", 0)
label(233, 362, "Draft: symbols pending verification", 12, "#935418", 0)

root = fig.getsvg()
root.set('width', f'{width}px')
root.set('height', f'{height}px')
ElementTree.ElementTree(root).write('diagram.svg', encoding='utf-8')
