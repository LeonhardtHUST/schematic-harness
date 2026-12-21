"""Read the archived drawings with Poppler. Never execute the exported sources."""
from pathlib import Path
from subprocess import check_output
from xml.etree import ElementTree as ET
import re


def numbers(value):
    return [float(s) for s in re.findall(r'-?\d+(?:\.\d+)?', value)]


def delta(reference, actual):
    assert len(reference) == len(actual), (reference, actual)
    return max(abs(a - b) for a, b in zip(reference, actual))


def check(folder):
    web = ET.parse(folder / 'web.svg').getroot()
    py = ET.parse(folder / 'schemdraw.svg').getroot()
    pdf = folder / 'diagram.pdf'
    paths = ET.fromstring(check_output(['pdftocairo', '-svg', str(pdf), '-']))
    words = ET.fromstring(check_output(['pdftotext', '-bbox', str(pdf), '-']))
    left, top, width, height = numbers(web.get('viewBox'))
    assert numbers(py.get('viewBox')) == [0, 0, width, height]
    page = words.find('.//{*}page')
    assert delta([width, height], [float(page.get(k)) / .75 for k in ('width','height')]) < .02

    # Absolute top-level wires precede the symbols in each backend.
    wires = [numbers(node.get('d')) for group in web.findall('{*}g')
             if group.get('stroke') == '#08796b' for node in group.findall('{*}path')]
    polylines = py.findall('{*}polyline')
    strokes = [n for n in paths.findall('.//{*}path') if n.get('stroke-width')]
    errors = []
    for i, wire in enumerate(wires):
        points = [v - (left,top)[j%2] for j,v in enumerate(wire)]
        assert delta(points, numbers(polylines[i].get('points'))) < .001
        # Poppler's SVG output has a root page transform. Here the path is
        # in unscaled PostScript points with its origin at the top left.
        coords = numbers(strokes[i].get('d'))
        errors.append(delta(points, [v / (.75,-.75)[j%2] for j,v in enumerate(coords)]))

    # The archived examples have no rotated pin text.
    labels = [(n.text, float(n.get('x')) - left, float(n.get('y')) - top)
              for n in web.findall('{*}text')]
    for group in web.findall('{*}g'):
        for n in group.findall('{*}text'):
            x, y, angle = numbers(group.get('transform'))
            assert angle == 0
            labels.append((n.text, x+float(n.get('x'))-left, y+float(n.get('y'))-top))
    svg_labels = [(n.text, float(n.get('x')), float(n.get('y'))) for n in py.findall('{*}text')]
    assert sorted(labels) == sorted(svg_labels)
    tokens = list(words.findall('.//{*}word'))
    for text, x, y in labels:
        # Monospaced font has 0.6 em advance. Match each word's centre.
        size = next(float(n.get('font-size')) for n in py.findall('{*}text')
                    if n.text == text and float(n.get('x')) == x and float(n.get('y')) == y)
        for match in re.finditer(r'\S+', text):
            word_x = x + ((match.start()+match.end()-len(text))/2)*size*.6
            def distance(n):
                centre = [(float(n.get(k+'Min'))+float(n.get(k+'Max')))/1.5 for k in 'xy']
                return delta([word_x, y], centre)
            found = min((n for n in tokens if n.text == match.group()), key=distance)
            errors.append(distance(found))
            tokens.remove(found)
    assert not tokens and max(errors)<.1, (tokens, max(errors))
    print(folder.name, len(wires), 'wires,', len(labels), 'labels, max PDF deviation', round(max(errors),4))


if __name__ == '__main__':
    for case in ['rc','opamp','chip','noninverting','pullups']:
        check(Path(__file__).parent / case)
