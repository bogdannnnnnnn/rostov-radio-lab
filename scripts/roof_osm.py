#!/usr/bin/env python3
"""Verify selected footprint ways and building:levels against the local OSM snapshot."""
import argparse
import hashlib
import json
from pathlib import Path
import xml.etree.ElementTree as ET

DATA=Path(__file__).resolve().parents[1]/"public/data/research"


def main(source):
    sites=[s for s in json.loads((DATA/"inputs.json").read_text())["sites"] if s["scenario"]=="roofs"]
    targets={s["id"]:set((round(x,7),round(y,7)) for x,y in s["footprint"][0]) for s in sites}
    vertices=set().union(*targets.values())
    matched, found = {}, {}
    context=ET.iterparse(source,events=("start","end"))
    _, root=next(context)
    for event,e in context:
        if event!="end":continue
        if e.tag=="node":
            xy=round(float(e.get("lon")),7),round(float(e.get("lat")),7)
            if xy in vertices: matched[e.get("id")]=xy
            root.clear()
        elif e.tag=="way":
            tag={c.get("k"):c.get("v") for c in e.findall("tag")}
            if tag.get("building:levels")=="14" and "building" in tag:
                coordinates={matched.get(c.get("ref")) for c in e.findall("nd")}
                for key,target in targets.items():
                    if target <= coordinates and len(target)>=4:
                        assert key not in found,"Ambiguous equivalent source building"
                        found[key]={"osmType":"way","osmId":int(e.get("id")),
                                    "osmVersion":e.get("version"),"tags":{k:tag[k] for k in ("building","building:levels","height") if k in tag},
                                    "matchedFootprintVertices":len(target),
                                    "url":"https://www.openstreetmap.org/way/"+e.get("id")}
            root.clear()
    assert set(found)==set(targets), (found,targets.keys())
    out={"source":"geo/buildings.osm","sha256":hashlib.sha256(source.read_bytes()).hexdigest(),
         "attribution":"© OpenStreetMap contributors; ODbL 1.0; https://www.openstreetmap.org/copyright",
         "selectionEvidence":found}
    (DATA/"osm_sites.json").write_text(json.dumps(out,indent=2)+"\n")
    print(json.dumps(found))


if __name__=="__main__":
    a=argparse.ArgumentParser(description=__doc__);a.add_argument("osm",type=Path);main(a.parse_args().osm)
