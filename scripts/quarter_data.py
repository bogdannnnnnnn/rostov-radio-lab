#!/usr/bin/env python3
"""Rebuild the quarter derivative from the local OSM extract and SBR CSV."""
import csv
import hashlib
import json
import math
import re
import shutil
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "rostov-radio-lab/public/data/quarter"
OSM = ROOT / "geo/rostov_block.osm"
CSV = ROOT / "results/maps/C/raytracing_block.csv"


def build():
    root = ET.parse(OSM).getroot()
    nodes = {n.get("id"): (float(n.get("lat")), float(n.get("lon"))) for n in root.findall("node")}
    south, north = min(p[0] for p in nodes.values()), max(p[0] for p in nodes.values())
    west, east = min(p[1] for p in nodes.values()), max(p[1] for p in nodes.values())
    lat0, lon0 = (south + north) / 2, (west + east) / 2
    def xy(lat, lon):
        return [round((lon - lon0) * 111320 * math.cos(math.radians(lat0)), 3),
                round((lat - lat0) * 111320, 3)]
    buildings = []
    for way in root.findall("way"):
        tags = {t.get("k"): t.get("v") for t in way.findall("tag")}
        if "building" not in tags:
            continue
        refs = [n.get("ref") for n in way.findall("nd")]
        assert refs[0] == refs[-1] and all(ref in nodes for ref in refs)
        height = re.fullmatch(r"\s*(\d+(?:\.\d+)?)\s*(?:m)?\s*", tags.get("height", ""))
        levels = re.fullmatch(r"\s*(\d+(?:\.\d+)?)\s*", tags.get("building:levels", ""))
        h, source = (float(height.group(1)), "height") if height else ((float(levels.group(1)) * 3, "levels") if levels else (9, "assumed"))
        buildings.append({"id": way.get("id"), "points": [xy(*nodes[r]) for r in refs[:-1]],
                          "height": h, "heightSource": source})
    with CSV.open(newline="") as f:
        receivers = []
        for row in csv.DictReader(f):
            number = lambda key: None if row[key] == "NaN" else float(row[key])
            lat, lon = number("Latitude"), number("Longitude")
            receivers.append({"lat": lat, "lon": lon, "xy": xy(lat, lon), "rays": int(row["RayCount"]),
                              "sbr": number("SBR_dBm"), "uma": number("UMa_dBm"), "delta": number("Difference_dB")})
    assert len(nodes) == 879 and len(buildings) == 115 and len(receivers) == 81
    assert sum(r["sbr"] is None for r in receivers) == 7
    return {"origin": [lat0, lon0], "bounds": [south, west, north, east],
            "extent": [xy(south, west), xy(north, east)], "tx": {"xy": [0, 0], "height": 25},
            "buildings": buildings, "receivers": receivers,
            "sha256": {str(p.relative_to(ROOT)): hashlib.sha256(p.read_bytes()).hexdigest() for p in (OSM, CSV)}}


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "quarter.json").write_text(json.dumps(build(), separators=(",", ":"), allow_nan=False))
    shutil.copyfile(OSM, OUT / "rostov_block.osm")
    shutil.copyfile(CSV, OUT / "raytracing_block.csv")
