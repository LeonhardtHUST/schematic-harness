# Candidate schematic only. Symbol verification pending.
# Schemdraw 0.23 SVG backend. Coordinates reflect the saved canvas.
from xml.etree import ElementTree
from schemdraw.backends import svg
from schemdraw.types import BBox

svg.config.text = 'text'
width, height = 643, 403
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

fig.poly([[191,-224],[67,-224],[67,-177]], closed=False, capstyle='butt', joinstyle='miter', color="#08796b", fill="none", lw=2, zorder=1)
fig.poly([[411,-250],[535,-250],[535,-177]], closed=False, capstyle='butt', joinstyle='miter', color="#08796b", fill="none", lw=2, zorder=1)
fig.poly([[67,-57],[535,-57]], closed=False, capstyle='butt', joinstyle='miter', color="#08796b", fill="none", lw=2, zorder=1)
fig.poly([[223,-201],[379,-201],[379,-325],[223,-325],[223,-201]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="#ffffff", lw=2, zorder=1)
label(243, 224, "1", 13, "#16384b", 0)
fig.poly([[223,-224],[191,-224]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((191, -224), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(243, 250, "2", 13, "#16384b", 0)
fig.poly([[223,-250],[191,-250]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((191, -250), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(243, 276, "3", 13, "#16384b", 0)
fig.poly([[223,-276],[191,-276]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((191, -276), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(243, 302, "4", 13, "#16384b", 0)
fig.poly([[223,-302],[191,-302]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((191, -302), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(359, 302, "5", 13, "#16384b", 0)
fig.poly([[379,-302],[411,-302]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((411, -302), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(359, 276, "6", 13, "#16384b", 0)
fig.poly([[379,-276],[411,-276]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((411, -276), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(359, 250, "7", 13, "#16384b", 0)
fig.poly([[379,-250],[411,-250]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((411, -250), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(359, 224, "8", 13, "#16384b", 0)
fig.poly([[379,-224],[411,-224]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((411, -224), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
fig.poly([[77,-89],[77,-145],[57,-145],[57,-89],[77,-89]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="#ffffff", lw=2, zorder=1)
fig.poly([[67,-89],[67,-57]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((67, -57), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
fig.poly([[67,-145],[67,-177]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((67, -177), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
fig.poly([[545,-89],[545,-145],[525,-145],[525,-89],[545,-89]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="#ffffff", lw=2, zorder=1)
fig.poly([[535,-89],[535,-57]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((535, -57), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
fig.poly([[535,-145],[535,-177]], closed=False, capstyle='butt', joinstyle='miter', color="#24455a", fill="none", lw=2, zorder=1)
fig.circle((535, -177), 2.5, color="#08796b", fill="#08796b", lw=2, zorder=1)
label(234, 186.5, "U1", 17, "#16384b", 0)
label(253, 339, "LM393P", 16, "#16384b", 0)
label(94, 106, "R1", 17, "#16384b", 0)
label(113, 128, "4.7 kΩ", 16, "#16384b", 0)
label(562, 106, "R2", 17, "#16384b", 0)
label(581, 128, "4.7 kΩ", 16, "#16384b", 0)
label(159, 250, "REF_A", 14, "#08796b", 0)
label(163.5, 276, "IN_A", 14, "#08796b", 0)
label(167.5, 302, "GND", 14, "#08796b", 0)
label(438.5, 302, "IN_B", 14, "#08796b", 0)
label(443, 276, "REF_B", 14, "#08796b", 0)
label(447.5, 224, "VCC_IC", 14, "#08796b", 0)
label(155, 211, "OUT_A", 14, "#08796b", 0)
label(495, 263, "OUT_B", 14, "#08796b", 0)
label(67, 39, "V_PULLUP", 14, "#08796b", 0)
label(321.5, 386, "Draft: symbols pending verification", 12, "#935418", 0)

root = fig.getsvg()
root.set('width', f'{width}px')
root.set('height', f'{height}px')
ElementTree.ElementTree(root).write('diagram.svg', encoding='utf-8')
