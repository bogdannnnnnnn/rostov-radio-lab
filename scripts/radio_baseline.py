#!/usr/bin/env python3
"""Publish the unmodified Radio Mobile baseline and a small directional extract."""
from pathlib import Path
import csv
import shutil

root = Path(__file__).resolve().parents[2]
source = root / "results/radiomobile/brand"
target = root / "rostov-radio-lab/public/data/radio"
target.mkdir(parents=True, exist_ok=True)
for name in ("actual_summary.json", "directional_radii.csv", "DL_native_overlay.kmz", "UL_native_overlay.kmz"):
    shutil.copyfile(source / name, target / name)
for direction in ("DL", "UL"):
    shutil.copyfile(source / f"native/A_{direction}_mask.png", target / f"{direction}_mask.png")
with (source / "directional_radii.csv").open(newline="") as src, (target / "directional_extract.csv").open("w", newline="") as dst:
    reader = csv.DictReader(src)
    writer = csv.DictWriter(dst, fieldnames=reader.fieldnames)
    writer.writeheader()
    writer.writerows(row for row in reader if int(row["azimuth_deg"]) % 30 == 0)

# Run with geo/.venv/bin/python to include the OSM reference layers. The
# boundary is the already selected OSM municipal relation, and linework is
# extracted from the project's legal Geofabrik snapshot, not hand-drawn.
try:
    import json
    import osmium
    from shapely.geometry import LineString, shape, mapping

    class Reference(osmium.SimpleHandler):
        def __init__(self):
            super().__init__()
            self.features = []

        def way(self, way):
            kind = ("road" if way.tags.get("highway") in
                    ("motorway", "trunk", "primary", "secondary") else
                    "river" if way.tags.get("waterway") == "river" else None)
            if not kind:
                return
            coords = [(n.lon, n.lat) for n in way.nodes if n.location.valid()]
            if len(coords) < 2 or not any(39.30 < x < 39.96 and 47.02 < y < 47.46 for x, y in coords):
                return
            line = LineString(coords).simplify(.00012, preserve_topology=False)
            self.features.append({"type": "Feature", "properties": {"kind": kind},
                                  "geometry": mapping(line)})

    handler = Reference()
    handler.apply_file(str(root / "geo/south-fed-district-261118.osm.pbf"), locations=True)
    boundary = json.loads((root / "geo/boundary.geojson").read_text())["features"][0]
    boundary["geometry"] = mapping(shape(boundary["geometry"]).simplify(.00012, preserve_topology=True))
    boundary["properties"] = {"kind": "boundary"}
    collection = {"type": "FeatureCollection", "source": "OpenStreetMap contributors, ODbL 1.0; Geofabrik 2026-11-18; relation 964255",
                  "features": [boundary, *handler.features]}
    (target / "reference.geojson").write_text(json.dumps(collection, separators=(",", ":")))
except ImportError:
    pass
