# Candidate schematic only. Symbol verification pending.
# Schemdraw 0.23 SVG backend. Coordinates reflect the saved canvas.
from xml.etree import ElementTree
from schemdraw.backends import svg
from schemdraw.types import BBox

svg.config.text = 'text'
width, height = 382, 335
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

fig.poly([[81,-130],[33,-130],[33,-156],[81,-156]], closed=False, capstyle='butt', joinstyle='miter', color="#08796b", fill="none", lw=2, zorder=1)
fig.poly([[301,-234],[349,-234],[349,-208],[301,-208]], closed=False, capstyle='butt', joinstyle='miter', color="#08796b", fill="none", lw=2, zorder=1)
fig.poly([[301,-182],[349,-182],[349,-156],[301,-156]], closed=False, capstyle='butt', joinstyle='miter', color="#08796b", fill="none", lw=2, zorder=1)
fig.poly([[113,-55],[269,-55],[269,-257],[113,-257],[113,-55]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="#ffffff", lw=2, zorder=1)
label(133, 78, "1", 13, "#16384b", 0)
fig.poly([[113,-78],[81,-78]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((81, -78), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(133, 104, "2", 13, "#16384b", 0)
fig.poly([[113,-104],[81,-104]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((81, -104), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(133, 130, "3", 13, "#16384b", 0)
fig.poly([[113,-130],[81,-130]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((81, -130), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(133, 156, "4", 13, "#16384b", 0)
fig.poly([[113,-156],[81,-156]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((81, -156), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(133, 182, "5", 13, "#16384b", 0)
fig.poly([[113,-182],[81,-182]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((81, -182), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(133, 208, "10", 13, "#16384b", 0)
fig.poly([[113,-208],[81,-208]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((81, -208), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(133, 234, "7", 13, "#16384b", 0)
fig.poly([[113,-234],[81,-234]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((81, -234), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(249, 234, "6", 13, "#16384b", 0)
fig.poly([[269,-234],[301,-234]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((301, -234), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(249, 208, "9", 13, "#16384b", 0)
fig.poly([[269,-208],[301,-208]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((301, -208), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(249, 182, "8", 13, "#16384b", 0)
fig.poly([[269,-182],[301,-182]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((301, -182), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(249, 156, "12", 13, "#16384b", 0)
fig.poly([[269,-156],[301,-156]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((301, -156), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(249, 130, "11", 13, "#16384b", 0)
fig.poly([[269,-130],[301,-130]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((301, -130), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(249, 104, "13", 13, "#16384b", 0)
fig.poly([[269,-104],[301,-104]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((301, -104), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(249, 78, "14", 13, "#16384b", 0)
fig.poly([[269,-78],[301,-78]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((301, -78), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(124, 40.5, "U1", 17, "#16384b", 0)
label(158, 271, "SN74HC00N", 16, "#16384b", 0)
label(53.5, 78, "IN_A", 14, "#08796b", 0)
label(53.5, 104, "IN_B", 14, "#08796b", 0)
label(53.5, 182, "IN_C", 14, "#08796b", 0)
label(53.5, 208, "IN_D", 14, "#08796b", 0)
label(57.5, 234, "GND", 14, "#08796b", 0)
label(324.5, 130, "OUT", 14, "#08796b", 0)
label(328.5, 104, "IN_E", 14, "#08796b", 0)
label(324.5, 78, "VCC", 14, "#08796b", 0)
label(58, 143, "Y1", 14, "#08796b", 0)
label(324, 221, "Y2", 14, "#08796b", 0)
label(324, 169, "Y3", 14, "#08796b", 0)
label(191, 318, "Draft: symbols pending verification", 12, "#935418", 0)

root = fig.getsvg()
root.set('width', f'{width}px')
root.set('height', f'{height}px')
ElementTree.ElementTree(root).write('diagram.svg', encoding='utf-8')
