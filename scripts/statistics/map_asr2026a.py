"""Bind the 2025 table to OrgMast using exact normalized names within verified division boundaries."""
from collections import defaultdict
from pathlib import Path
import json
import re
import unicodedata
from asr2026a import SHA

world = [20731,10042,13902,13733,14197,10344,10455,13276,20742,13153,13370,13018,20743]
root = Path("dist/statistics")
table = json.loads((root/"asr2026a.json").read_text(encoding="utf8"))
orgs = json.loads(Path("data/master/organizations.json").read_text(encoding="utf8"))["organizations"]
prior = json.loads(Path("data/statistics/annual.json").read_text(encoding="utf8"))
normalized = defaultdict(list)


def key(s):
    s = unicodedata.normalize("NFKC",s).lower().replace("&"," and ")
    s = re.sub(r"^\d+\s+","",s)
    s = re.sub(r"\bof (?:sda|seventh-day adventists)(?:,? inc\.?)?$","",s)
    s = s.replace("of the sda church", "of the seventh-day adventist church")
    s = re.sub(r"\breg$","region",s)
    for k,v in {"conf":"conference","miss":"mission","un":"union","div":"division"}.items():
        s = re.sub(r"\b"+k+r"\b",v,s)
    return "".join(ch for ch in s if ch.isalnum())


for org in orgs:
    if org["level"] < 2:
        continue
    division = int(org["tree_path"].split("||")[1].strip("|"))
    normalized[division,key(org["name"])].append(org["structure_id"])

seen = {}
evidence = {}
unlinked = []
position = 0
totals = [r for r in table if r["label"]=="DIVISION TOTALS"]
summary = [r for r in table if r["page"]==22 and re.match(r"^([1-9]|1[0-3]) ",r["label"])][-13:]
# The final 13 named numbered rows 1..13 on page 22 are the division summaries.
assert len(totals)==len(summary)==len(world)
for a,b,ident in zip(totals,summary,world):
    org = next(x for x in orgs if x["structure_id"]==ident)
    assert a["values"]==b["values"] and key(org["name"])==key(b["label"]), (ident,a,b)

def register(ident,r,year=2025,variant="detail"):
    assert r["valid"] and not r["delta"]
    code=(ident,year)
    if code in seen:
        assert seen[code]["values"]==r["values"],(ident,seen[code],r)
        return
    seen[code]=dict(year=year,id=ident,page=r["page"],doc="ASR2026A",variant=variant,values=r["values"])
    evidence[str(ident)+"-"+str(year)]=[r["page"],r["y"],r["label"]]

for ident,r in zip(world,summary):
    register(ident,r)


# Recheck every previously transcribed row, retaining its source location. A conflicting indexed summary
# is handled separately below. A numeric match is never used to assign a new organization's identity.
for old in prior:
    if old["doc"]!="ASR2026A" or old["variant"]=="summary":
        continue
    choices=[r for r in table if r["page"]==old["page"] and r["values"]==old["values"] and r["valid"]]
    assert choices,old
    r=next((v for v in choices if v["label"]!="Totals"),choices[0])
    register(old["id"],r,old["year"],old["variant"])

detail=next(r for r in table if r["page"]==17 and r["label"]=="Totals" and r["values"]==seen[13408,2025]["values"])
duplicate=next(r for r in table if r["page"]==18 and r["label"].startswith("81 East Indonesia"))
assert detail["values"]==duplicate["values"] and detail["values"][3]==96096
assert sum(x["values"][14] for x in summary+[r for r in table if r["page"]==22 and re.match(r"^1[4-7] ",r["label"])])==seen[10010,2025]["values"][14]

pending=defaultdict(list)
for r in table:
    if r["label"]=="DIVISION TOTALS":
        position+=1
        continue
    if not re.match(r"^\d+ ",r["label"]):
        continue
    if position==13:
        if r["page"]==22 and r["y"]>=summary[0]["y"]:
            break
        if r["page"]==21:
            division=10387 if "China" in r["label"] or "Hong Kong" in r["label"] else 32980
        else:
            division=32980 if r["y"]<next(x["y"] for x in table if x["page"]==22 and x["label"]=="Totals") else 10062
    else:
        division=world[position]
    matches=normalized[division,key(r["label"])]
    if r["label"]=="29 TRANS PACIFIC UNION MISS":
        # The direct membership row must not replace the union-wide summary.
        unlinked.append([r["page"],r["y"],r["label"],matches,"direct-only"])
        continue
    if r["label"]=="89 West Indonesia Union Mission" and division==13370:
        matches=[13131] # Historical unit, not WEIN (new in 2026).
    if len(matches)!=1 or not r["valid"] or r["delta"]:
        unlinked.append([r["page"],r["y"],r["label"],matches,"cells" if not r["valid"] else "mapping"])
        continue
    pending[matches[0]].append(r)
for ident,candidates in pending.items():
    distinct={tuple(r["values"]) for r in candidates}
    if (ident,2025) in seen:
        distinct.add(tuple(seen[ident,2025]["values"]))
    if len(distinct)>1:
        for r in candidates:
            unlinked.append([r["page"],r["y"],r["label"],[ident],"ambiguous"])
        continue
    register(ident,candidates[0])
assert position==13
out=list(seen.values())
out.append(dict(year=2025,id=13408,page=18,doc="ASR2026A",variant="summary",values=duplicate["values"]))
out.sort(key=lambda x:(x["page"],x["year"],x["id"],x["variant"]))
other=[x for x in prior if x["doc"]!="ASR2026A"]
for file,body in [("asr-evidence",dict(sha256=SHA,rows=evidence,eiuc_summary=[18,duplicate["y"],duplicate["label"]])),("asr-review",unlinked)]:
    (root/(file+".json")).write_text(json.dumps(body,ensure_ascii=False,indent=2),encoding="utf8")
(root/"annual.json").write_text("[\n"+",\n".join("  "+json.dumps(x,separators=(",",":")) for x in out+other)+"\n]\n",encoding="utf8")
print(len(out),"verified ASR records including prior and duplicate;",len(unlinked),"source rows for review")
