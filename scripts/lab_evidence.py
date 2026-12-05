"""Export an offline, attributed subset of the morphology and Ookla evidence."""
import csv
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
APP = ROOT / "rostov-radio-lab"


def read_csv(path):
    with (ROOT / path).open(encoding="utf-8-sig", newline="") as stream:
        return list(csv.DictReader(stream))


grid = read_csv("geo/rostov-na-donu_grid.csv")
observations = {int(r["cell_id"]): r for r in read_csv("geo/imagery/observations.csv")}
reviews = json.loads((ROOT / "geo/imagery/panorama_review.json").read_text())
panoramas = {p["cell_id"]: p for p in json.loads((ROOT / "geo/imagery/publish/panorama_gui_metadata.json").read_text())}
figures = json.loads((APP / "public/data/library/index.json").read_text())["figures"]
figure_map = {str(f["id"]): {k: f.get(k, "") for k in ("id", "url", "credit", "sourceUrl", "licenseUrl", "criterion")} for f in figures}
picture_ids = {
    949: ("3.3", "3.9", "3.19"), 964: ("3.4", "3.10", "3.17"),
    594: ("3.5", None, None), 1232: ("3.6", "3.11", None),
    1048: ("3.7", None, None), 406: ("3.8", None, None),
    981: (None, None, "3.18"), 1092: (None, None, "3.20"),
    1140: (None, "3.14", "3.21"), 948: (None, "3.12", "3.22"),
    1016: (None, "3.15", "3.23"), 823: (None, "3.13", None),
    952: (None, "3.16", None),
}
cells = []
for cell_id, ids in picture_ids.items():
    row = grid[cell_id]
    obs = observations.get(cell_id, {})
    pan = panoramas.get(cell_id)
    cells.append({
        "id": cell_id, **{k: float(row[k]) for k in ("lat", "lon", "area_km2", "bcr", "floors", "far")},
        "cls": int(float(row["cls"])),
        "observed": obs.get("observed", ""), "agreement": obs.get("agreement", ""),
        "proposal": obs.get("proposal_status", ""), "rationale": obs.get("rationale", ""),
        "figures": [figure_map[i] for i in ids if i and i in figure_map],
        "panorama": ({"url": pan["initial_public_url"], "author": pan["author"], "date": pan["capture_date"],
                      "access": pan["access_date"], **reviews[str(cell_id)]} if pan and str(cell_id) in reviews else None),
    })

tiles = []
for row in read_csv("results/market/ookla_city_tiles.csv"):
    pairs = re.findall(r"(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)", row["tile"])
    assert len(pairs) == 5
    tiles.append({"id": row["quadkey"], "polygon": [[float(x), float(y)] for x, y in pairs],
                  "dl": int(row["avg_d_kbps"]) / 1000, "ul": int(row["avg_u_kbps"]) / 1000,
                  "latency": int(row["avg_lat_ms"]), "tests": int(row["tests"])})
assert len(tiles) == 307 and sum(x["tests"] for x in tiles) == 779
assert abs(sum(t["dl"] * t["tests"] for t in tiles) / 779 - 57.1045994865) < 1e-8
landmarks = read_csv("results/market/locations/service_landmarks.csv")
boundary = json.loads((ROOT / "geo/boundary.geojson").read_text())["features"][0]["geometry"]
data = {"cells": cells, "tiles": tiles, "landmarks": landmarks, "boundary": boundary}
out = APP / "public/data/lab/evidence.json"
out.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
