# Candidate schematic only; not standards certification.
# Repeated net labels represent the same electrical net.
# Generated source only. The plugin never runs Python or a renderer.
# Execution requires an independent authorized runner; the plugin itself never runs this file.
import schemdraw
import schemdraw.elements as elm

with schemdraw.Drawing(canvas='svg', file='diagram.svg', show=False, margin=1.6) as drawing:
    drawing.config(font='JetBrains Maple Mono')
    drawing += elm.Dot().at((0, 0)).label("VIN", loc='left')
    drawing += elm.SourceV().at((0, 0)).right().length(4).reverse().label("V1", loc='top').label("DC 5", loc='bottom')
    drawing += elm.Dot().label("GND", loc='right')
    drawing += elm.Dot().at((0, -2.4)).label("VIN", loc='left')
    drawing += elm.ResistorIEC().at((0, -2.4)).right().length(4).label("R1", loc='top').label("1 kΩ", loc='bottom')
    drawing += elm.Dot().label("VOUT", loc='right')
    drawing += elm.Dot().at((0, -4.8)).label("VOUT", loc='left')
    drawing += elm.Capacitor().at((0, -4.8)).right().length(4).label("C1", loc='top').label("1 µF", loc='bottom')
    drawing += elm.Dot().label("GND", loc='right')
    drawing += elm.Label().at((0, -7.199999999999999)).label("Reference ground (SPICE node 0): GND", loc='right')
