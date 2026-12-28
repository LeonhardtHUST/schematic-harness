"""Offline locator checks for the private reference pack. No artwork is exported."""
import csv
import hashlib
import json
import sys
import zipfile
from collections import Counter
from pathlib import Path

import pymupdf

PACK_SHA256 = "bc17ac2c482d0615e3cc691a779a2d206ed3bda71142964793c52a67eaf067c6"
AUDIT = Path(__file__).resolve().parents[1] / "docs/standards-audit"


def require(condition, label):
    if not condition:
        raise ValueError(f"Reference mismatch: {label}")


def digest(data):
    return hashlib.sha256(data).hexdigest()


def verify(pack, directory):
    # Pin the archive before interpreting any embedded path or index.
    require(digest(pack.read_bytes()) == PACK_SHA256, "pack")
    with zipfile.ZipFile(pack) as archive:
        def read(name):
            return archive.read("标准化图元参考包/" + name)

        manifest = read("SHA256SUMS").decode().splitlines()
        for line in manifest:
            sha, name = line.split("  ", 1)
            require(digest(read(name)) == sha, name)

        def rows(name):
            return [json.loads(line) for line in read(name + ".jsonl").splitlines()]

        sources = json.loads(read("source-files.json"))["source_files"]
        gb = rows("gbt/symbols")
        iec = rows("iec/symbols")
        notes = csv.DictReader(read("iec/application-notes.csv").decode("utf-8-sig").splitlines())
        ieee = {key: rows("ieee/catalog" + suffix) for key, suffix in
                [("IEEE91", "-91"), ("IEEE315", ""), ("IEEE315A", "-315a")]}
        locators = json.loads(read("ieee/shape-locators-91.json"))

    report = json.loads((AUDIT / "report.json").read_text())
    require(report["sources"] == digest((AUDIT / "sources.sha256").read_bytes()), "source list")
    require(report["rules"] == digest((AUDIT / "current.yaml").read_bytes()), "review rules")
    pages = report["pages"]
    found = {}
    boxes = 0

    def locate(pdf, page, box, key, xref=None, sha=None):
        nonlocal boxes
        require(1 <= page <= len(pdf), key)
        rect = pymupdf.Rect(box)
        require(not rect.is_empty and rect in pdf[page - 1].rect, key)
        if xref is not None:
            require(digest(pdf.xref_stream_raw(xref)) == sha, key)
        boxes += 1

    for record in sources:
        key = record["file_key"]
        path = directory / record["member"]
        require(path.stat().st_size == record["bytes"], key)
        require(digest(path.read_bytes()) == record["sha256"], key)
        with pymupdf.open(path) as pdf:
            require(len(pdf) == record["pages"], key)
            if key.startswith("gb"):
                for r in gb:
                    if r["source_member"] != record["member"]:
                        continue
                    sid = r["symbol_id"]
                    page = r["glyph_pdf_page_1based"]
                    locate(pdf, page, r["glyph_bbox_pdf_pt"], sid)
                    if sid in pages:
                        require(r["use_class"] == "standard_in_source_edition", sid)
                        found[sid] = [r["part"], page]
            if key == "iec":
                for r in iec:
                    sid = r["symbol_id"]
                    page = r["pdf_page_start"]
                    locate(pdf, page, r["source_image_bbox_pt_tl"], sid,
                           r["source_image_xref"], r["source_image_pdf_stream_sha256"])
                    if sid in pages:
                        require(r["status"] == "Standard" and r["snapshot"] == "2025-06-03", sid)
                        found[sid].append(page)
                for note in notes:
                    if note["application_note_id"] == "A00348":
                        found["A00348"] = [12, 205, int(note["pdf_page_start"])]
            if key == "ieee91":
                require(locators["source_file_sha256"] == record["sha256"], key)
                catalog = {r["id"]: r["pdf_page"] for r in ieee["IEEE91"]}
                for r in locators["locators"]:
                    sid = r["catalog_id"]
                    require(catalog[sid] == r["pdf_page"], sid)
                    locate(pdf, r["pdf_page"], r["source_glyph_bbox_pt"], sid,
                           r["source_image_xref"], r["source_image_raw_stream_sha256"])

    for family, records in ieee.items():
        for r in records:
            key = family + ":" + r["clause"]
            if key in pages:
                found[key] = [r["pdf_page"]]
    for sid, page in pages.items():
        require(found.get(sid) == page, sid)
    require(boxes == len(gb) + len(iec) + len(locators["locators"]), "locations")
    return {
        "pack_sha256": PACK_SHA256,
        "manifest_files": len(manifest),
        "source_files": len(sources),
        "gbt": dict(Counter(r["use_class"] for r in gb)),
        "iec": len(iec),
        "ieee": {k: len(v) for k, v in ieee.items()},
        "boxes": boxes,
        "project_references": len(found),
        "rules": report["rules"],
        "sources": report["sources"],
    }


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("Usage: check-symbol-references.py PACK.zip STANDARDS_DIRECTORY")
    print(json.dumps(verify(Path(sys.argv[1]), Path(sys.argv[2])), indent=2))
