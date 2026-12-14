"""Read the supplied advance release with column coordinates. Fail closed on another edition."""
from pathlib import Path
import hashlib
import json
import re
import sys
import pdfplumber

SHA = "6eb7835f0c1c7dc74a33d55340a7f7209346d54391af9812b55a0bd326412dc6"
RIGHT = [190.1,213.2,242.2,272,298.8,323.9,345.2,370.3,392.3,416.9,441.2,465.6,489.9,514.2,545,574.9]


def rows(pdf):
    for i, page in enumerate(pdf.pages[1:], 2):
        assert page.width == 612 and page.height == 792
        records = []
        for char in sorted(page.chars, key=lambda x: (x["top"], x["x0"])):
            if char["top"] < 136 or not char["text"].strip():
                continue
            if not records or char["top"] - records[-1][0] > 1.4:
                records.append((char["top"], []))
            records[-1][1].append(char)
        for y,line in records:
            cells = [[] for _ in RIGHT]
            label = ""
            last = 0
            for char in sorted(line,key=lambda x:x["x0"]):
                if char["x1"] <= 165:
                    if char["x0"] > last+1.1:
                        label+=" "
                    last=char["x1"]
                    label+=char["text"]
                else:
                    for j,right in enumerate(RIGHT):
                        if char["x1"] <= right+1.4:
                            cells[j].append(char["text"])
                            break
            raw=["".join(c) for c in cells]
            raw[0]=re.sub(r"^\.+(?=\d)","",raw[0])
            if re.fullmatch(r"\.{3,}", raw[0]):
                raw[0]="..."
            if not any(c.isdigit() for s in raw for c in s):
                continue
            label=label.strip(" .")
            valid=all(re.fullmatch(r"[0-9]{1,3}(?:,[0-9]{3})*|[0-9]+|\.\.\.|…",s) for s in raw)
            values=[int(s.replace(",","")) if re.fullmatch(r"\d[\d,]*",s) else None for s in raw]
            balance=sum(n or 0 for n in values[3:9])-sum(n or 0 for n in values[9:15])
            yield dict(page=i,y=round(y,1),label=label,values=values,valid=valid,delta=balance,
                       **({} if valid else dict(raw=raw)))
        page.close()


def main(path):
    assert hashlib.sha256(path.read_bytes()).hexdigest()==SHA
    with pdfplumber.open(path) as pdf:
        assert len(pdf.pages)==22
        table=list(rows(pdf))
    output=Path("dist/statistics/asr2026a.json")
    output.parent.mkdir(exist_ok=True,parents=True)
    output.write_text(json.dumps(table,ensure_ascii=False,indent=2),encoding="utf8")
    print(len(table),"rows,",sum(x["valid"] for x in table),"with 16 cells,",
          sum(x["valid"] and x["delta"]==0 for x in table),"with matching balances")


if __name__=="__main__":
    main(Path(sys.argv[1]))
