"""Check the generated symbol sheets. No TeX or Python source is executed here."""
from collections import Counter
from pathlib import Path
from xml.etree import ElementTree
import json
import math
import re

import pymupdf
import schemdraw


def delta(expected, actual):
    return max(abs(x - y) for x, y in zip(expected, actual, strict=True))


def compare_svg(sheet):
    svg = ElementTree.parse("diagram.svg").getroot()
    assert list(map(float, svg.get("viewBox").split())) == [0, 0, sheet["width"], sheet["height"]]
    for item, node in zip(sheet["items"], svg, strict=True):
        tag = node.tag.split("}")[-1]
        if item["kind"] == "text":
            assert tag == "text" and node.text == item["text"]
            assert float(node.get("font-size")) == item["size"]
            assert node.get("fill") == item["fill"]
            angle = item.get("angle", 0)
            if angle:
                rotate = re.fullmatch(r"rotate\((.*)\)", node.get("transform"))
                assert list(map(float, rotate[1].split())) == [angle, item["x"], item["y"]]
            else:
                assert node.get("transform") is None
            assert [float(node.get(k)) for k in ("x", "y")] == [item["x"], item["y"]]
            continue
        style = dict(p.split(":") for p in node.get("style").split(";") if p)
        assert style["stroke"] == item["stroke"] and style["fill"] == item["fill"]
        assert float(style["stroke-width"]) == item["width"]
        if item["kind"] == "circle":
            assert tag == "circle"
            assert [float(node.get(k)) for k in ("cx", "cy", "r")] == [item[k] for k in ("x", "y", "r")]
        else:
            closed = item.get("closed", False)
            assert tag == ("polygon" if closed else "polyline")
            points = [list(map(float, p.split(","))) for p in node.get("points").split()]
            if closed:
                assert points[0] != points[-1]
                points.append(points[0])
            for expected, actual in zip(item["points"], points, strict=True):
                assert delta(expected, actual) < .001


def compare_pdf(sheet):
    doc = pymupdf.open("diagram.pdf")
    assert len(doc) == 1
    page = doc[0]
    scale = .75
    assert delta([sheet["width"] * scale, sheet["height"] * scale], page.rect[2:]) < .01
    # Check explicit closepath separately. get_drawings expands h to a line.
    closed = re.findall(rb"(?<!\S)(h\s+)?(?:B|S|f)(?!\S)", page.read_contents())
    shapes = (i for i in sheet["items"] if i["kind"] != "text")
    errors = []
    for shape, path, close in zip(shapes, page.get_drawings(), closed, strict=True):
        if shape["stroke"] == "none":
            assert path["type"] == "f" and path["width"] is None
        else:
            assert abs(path["width"] / scale - shape["width"]) < .001
        for field, key in (("stroke", "color"), ("fill", "fill")):
            if shape[field] == "none":
                assert path[key] is None
            else:
                rgb = [v / 255 for v in bytes.fromhex(shape[field][1:])]
                assert delta(rgb, path[key]) < .001 and path[field + "_opacity"] == 1
        segments = path["items"]
        if shape["kind"] == "circle":
            x, y, r = (shape[k] for k in ("x", "y", "r"))
            assert [op[0] for op in segments] == ["c"] * 4
            assert segments[0][1] == segments[-1][-1]
            errors.append(delta([x-r, y-r, x+r, y+r], [v/scale for v in path["rect"]]))
        else:
            assert bool(close) == shape.get("closed", False)
            points = shape["points"]
            # MuPDF folds axis-aligned boxes into one rectangle operator.
            if segments[0][0] == "re":
                assert close and len(segments) == 1 and len(points) == 5
                rect = segments[0][1]
                corners = [rect.tl, rect.tr, rect.br, rect.bl]
                for a in points[:-1]:
                    b = min(corners, key=lambda p: delta(a, p/scale))
                    errors.append(delta(a, b/scale))
                    corners.remove(b)
                continue
            for a, b, (op, u, v) in zip(points[:-1], points[1:], segments, strict=True):
                assert op == "l"
                errors.append(delta(a+b, [n/scale for n in [*u, *v]]))

    # JetBrains Maple Mono uses 0.6 em per character in these labels. Match
    # individual glyphs, including rotated pin numbers, in PDF paint order.
    chars = iter((char, line["dir"]) for block in page.get_text("rawdict")["blocks"]
                 for line in block.get("lines", []) for span in line["spans"]
                 for char in span["chars"] if not char["c"].isspace())
    for item in sheet["items"]:
        if item["kind"] != "text":
            continue
        angle = math.radians(item.get("angle", 0))
        direction = (math.cos(angle), math.sin(angle))
        for i, letter in enumerate(item["text"]):
            if letter.isspace():
                continue
            char, actual = next(chars)
            assert char["c"] == letter and delta(direction, actual) < .001
            offset = (i+.5-len(item["text"])/2) * .6 * item["size"]
            x, y = item["x"]+direction[0]*offset, item["y"]+direction[1]*offset
            a, b, c, d = char["bbox"]
            errors.append(delta([x, y], [(a+c)/(2*scale), (b+d)/(2*scale)]))
    assert next(chars, None) is None
    assert max(errors) < .1, max(errors)
    return round(max(errors), 5)


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Assertions must be enabled")
    sheet = json.loads(Path("sheet.json").read_text(encoding="utf-8"))
    compare_svg(sheet)
    counts = Counter("closed" if i.get("closed") else i["kind"] for i in sheet["items"])
    print(json.dumps({"schemdraw": schemdraw.__version__, "pymupdf": pymupdf.__version__,
                      "counts": dict(counts), "maxPdfDelta": compare_pdf(sheet)}))
