#!/usr/bin/env python3
"""Verify the frozen public experiment and its comparison/raster invariants."""
import csv
import hashlib
import json
from pathlib import Path
import re
import xml.etree.ElementTree as ET
import numpy as np
from PIL import Image

P=Path(__file__).resolve().parents[1]/"public/data/research"
def read(name):return json.loads((P/name).read_text())
def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    i,g,j,m,b,o=(read(n) for n in ("index.json","grid.json","jobs.json","measurement.json","inputs.json","osm_sites.json"))
    assert i["status"]=="complete-native" and len(j)==12 and len(i["sites"])==6
    assert len({(job["site"],job["link"]) for job in j})==12
    assert all(x["tags"]["building:levels"]=="14" for x in o["selectionEvidence"].values())
    assert len({x["osmId"] for x in o["selectionEvidence"].values()})==3
    runs={}
    for site in i["sites"]:
        sid=site["id"]
        rows=list(csv.reader((P/f"native/job_{sid}.txt").open(),delimiter="\t"))
        assert len(rows)==3 and all(len(r)==24 for r in rows)
        assert "exit=0" in (P/f"native/command_{sid}.txt").read_text()
        runs[sid]=rows[1:]
        for r,l in zip(rows[1:],("DL","UL")):
            assert r[2]=="roof_sector.ant" and float(r[5])==44 and float(r[7])==1.5
            assert float(r[8])==b["links"][l]["frequencyMHz"] and float(r[1])==b["links"][l]["systemGainDb"]
            assert float(r[9])==site["lat"] and float(r[10])==site["lon"]
    for p in (1,2,3):
        for a,b1 in zip(runs[f"G{p}"],runs[f"R{p}"]):
            assert all(a[n]==b1[n] for n in range(24) if n not in (0,9,10))
    for job in j:
        p=P/job["nativeMask"]; assert sha(p)==job["maskSha256"] and job["exitCode"]==0
        assert all(p.with_suffix(e).is_file() for e in (".geo",".kml",".log",".dat",".inf"))
        assert ET.parse(p.with_suffix(".kml")).getroot().tag.endswith("kml")
        dims=Image.open(p).size
        ties=[line.split() for line in p.with_suffix(".geo").read_text().splitlines() if line.startswith("TIEPOINT")]
        assert len(ties)==2 and [int(ties[1][k])+1 for k in (1,2)]==list(dims)
        log=p.with_suffix(".log").read_text()
        assert re.search(r"SRTM=\s*\d",log) and all(t in log for t in ("COMPUTE_COV","SAVE_PIC","END"))
    assert g["bounds"]==i["bounds"] and g["origin"]=="northwest" and g["order"].startswith("row-major")
    w,h=g["width"],g["height"]
    assert w*h==g["cellCount"]==2500 and m["commonValidCells"]==g["effectiveCellCount"]
    w,s,e,n=g["bounds"]
    assert abs(g["spacingDeg"]["longitude"]*g["width"]-(e-w))<1e-12
    assert abs(g["spacingDeg"]["latitude"]*g["height"]-(n-s))<1e-12
    ns=[np.array(g["bands"][l]) for l in ("DL","UL","twoWay")]
    assert np.array_equal(ns[0]==255,ns[1]==255) and np.array_equal(ns[0]==255,ns[2]==255)
    safe=ns[0]!=255
    assert int(np.sum(safe))==g["effectiveCellCount"]
    assert np.all((ns[2][safe]&~ns[0][safe])==0) and np.all((ns[2][safe]&~ns[1][safe])==0)
    for link,v in g["bands"].items():
        a=np.array(v); assert len(a)==2500 and set(np.unique(a))<={0,1,2,3,255}
        red={k:np.array(x) for k,x in g["redundancy"][link].items()}
        assert all(v.shape==a.shape for v in red.values())
        assert np.all(red["differenceCode"][~safe]==255)
        assert np.all((red["differenceCode"][safe]>=0)&(red["differenceCode"][safe]<=6))
        assert np.all(red["differenceCode"][safe]==red["roofs"][safe]-red["baseline"][safe]+3)
        for bit,s in [(1,"baseline"),(2,"roofs")]:
            r=next(z for z in i["results"] if z["link"]==link and z["scenario"]==s)
            assert np.all(red[s][~safe]==-1)
            assert np.all((red[s][safe]>=0)&(red[s][safe]<=3))
            assert int(np.sum((a&bit!=0)&safe))==r["coveredCells"]
            assert np.array_equal(red[s][safe]>0,a[safe]&bit!=0)
            assert r["connectedCells"]<=r["coveredCells"]
        c=next(x for x in i["changes"] if x["link"]==link)
        assert c["gainCells"]==int(np.sum(a==2)) and c["lossCells"]==int(np.sum(a==1))
        assert abs(c["gainKm2"]-c["lossKm2"]-c["netKm2"])<1e-9
    assert len(i["maps"])==12
    for x in i["maps"]:
        assert x["bounds"]==i["bounds"] and x["scenario"] in ("baseline","roofs","comparison")
        assert Image.open(P/x["path"]).size==(50,50)
        values=g["bands"][x["link"]]
        if x["kind"]=="coverage":
            bit=1 if x["scenario"]=="baseline" else 2
            values=[255 if v==255 else int(bool(v&bit)) for v in values]
        elif x["kind"]=="redundancy":values=g["redundancy"][x["link"]]["differenceCode"]
        palette={l["value"]:bytes.fromhex(l["color"].lstrip("#")) for l in x["legend"]}
        assert Image.open(P/x["path"]).convert("RGB").tobytes()==b"".join(palette[v] for v in values)
    assert read("provenance.json")["antennaAudit"]["nativeRepeatByteIdentical"]
    assert not list(P.rglob("*.exe")) and not list(P.rglob("*.dll"))
    for path in P.rglob("*"):
        if path.is_file() and path.suffix not in (".png",):
            payload=path.read_bytes()
            assert not any(token in payload for token in (b"/Users/",b"/private/var/",b"/var/folders/")),path
    text="PASS: 12 completed native jobs / 6 actual zero exits; equal pair inputs except output name and centre; verified OSM ways; native SHA, GEO dimensions, KML, sector audit, 12 derived maps and pixel palettes; same safe cell set, DL/UL/paired bit semantics, two-way subset and area accounting. No binaries/private paths in published artifacts."
    (P/"validation.txt").write_text(text+"\n")
    manifest={str(f.relative_to(P)):sha(f) for f in sorted(P.rglob("*")) if f.is_file() and f.name!="manifest.sha256.json"}
    (P/"manifest.sha256.json").write_text(json.dumps(manifest,indent=2)+"\n")
    print(text)


if __name__=="__main__":
    main()
