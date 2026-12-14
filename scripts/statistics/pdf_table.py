"""Extract a reviewed ASR layout. Never publish or guess organization IDs from text."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
import pdfplumber


def parse_cell(value):
    text = "".join(value.split())
    if text in {"...", "…"}:
        return None
    if not re.fullmatch(r"\d+|\d{1,3}(?:,\d{3})+", text, flags=re.ASCII):
        raise ValueError("Unreadable or blank cell " + repr(text))
    return int(text.replace(",", ""))


def table_row(page, spec, bounds):
    top, bottom = spec["vertical"]
    if not 0 <= top < bottom <= page.height:
        raise ValueError("Invalid row bounds")
    words = [word for word in page.extract_words(x_tolerance=1, y_tolerance=1)
             if top <= (word["top"] + word["bottom"]) / 2 < bottom]
    words.sort(key=lambda w: w["x0"])
    label = " ".join(w["text"] for w in words if w["x1"] <= bounds[0])
    if not spec["label"] or label.strip() != spec["label"].strip():
        raise ValueError("Unexpected label " + repr(label))
    cells = [[] for _ in range(16)]
    for word in words:
        if word["x1"] <= bounds[0]:
            continue
        for i, (x0, x1) in enumerate(zip(bounds, bounds[1:])):
            if x0 <= word["x0"] and word["x1"] <= x1:
                cells[i].append(word["text"])
                break
        else:
            raise ValueError("Text outside or across column boundaries")
    raw = [" ".join(cell) for cell in cells]
    return raw, [parse_cell(cell) for cell in raw]


def extract(source, layout, dest):
    plan = json.loads(layout.read_text(encoding="utf8"))
    if source.stat().st_size > 48 * 1024**2 or plan["sha256"] != sha256(source.read_bytes()).hexdigest():
        raise ValueError("Wrong file size or hash")
    if not re.fullmatch(r"ASR20\d\dA?", plan["doc"]):
        raise ValueError("Invalid ASR edition")
    evidence, results, failed = [], [], []
    dest.mkdir(parents=True, exist_ok=False)
    with pdfplumber.open(source) as pdf:
        for section in plan["pages"]:
            n = section["page"]
            if not 1 <= n <= len(pdf.pages):
                raise ValueError("Invalid PDF page")
            page = pdf.pages[n - 1]
            bounds = section["bounds"]
            if len(bounds) != 17 or sorted(set(bounds)) != bounds or not 0 < bounds[0] < bounds[-1] <= page.width:
                raise ValueError("Expected 17 increasing boundaries for 16 columns")
            if not section["header"] or section["header"] not in (page.extract_text() or ""):
                raise ValueError("Page header does not match")
            for spec in section["rows"]:
                meta = dict(year=spec["year"], id=spec["id"], page=n, doc=plan["doc"], variant=spec["variant"])
                try:
                    raw, values = table_row(page, spec, bounds)
                    evidence.append(dict(**meta, raw=raw, label=spec["label"], vertical=spec["vertical"]))
                    results.append(dict(**meta, values=values))
                except ValueError as err:
                    failed.append(dict(**meta, error=str(err)))
            page.close()
    for name, payload in [("evidence", evidence), ("errors", failed), ("table", results)]:
        (dest / (name + ".json")).write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf8")
    if failed or not results:
        raise ValueError("Review skipped or ambiguous rows before import")
    print(len(results), "candidate records, review visually before stats:extract")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("layout", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    extract(args.source, args.layout, args.destination)
