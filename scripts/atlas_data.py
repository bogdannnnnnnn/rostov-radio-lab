#!/usr/bin/env python3
"""Build compact, source-attested atlas chunks. Run with geo/.venv/bin/python."""
import csv, hashlib, json, math, sys, struct
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "rostov-radio-lab/public/data/atlas"
sys.path.insert(0, str(ROOT / "reports"))
from v4_geocarto import Streets, features

def rows(path):
    with path.open() as f:
        return list(csv.DictReader(f))

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def terrain(lat, lon):
    path = ROOT / "results/maps/terrain/N47E039.hgt"
    raw = path.read_bytes()
    side = math.isqrt(len(raw) // 2)
    assert side * side * 2 == len(raw)
    values = []
    for y in range(-1000, 1001, 50):
        for x in range(-1000, 1001, 50):
            latitude = lat + y / 111320
            longitude = lon + x / (111320 * math.cos(math.radians(lat)))
            col = round((longitude - 39) * (side - 1))
            row = round((48 - latitude) * (side - 1))
            height = struct.unpack_from(">h", raw, 2 * (row * side + col))[0]
            values.append(None if height == -32768 else height)
    return {"step": 50, "values": values, "sha256": digest(path), "source": "SRTM N47E039.hgt"}

def main():
    OUT.mkdir(parents=True, exist_ok=True)
    if "--terrain-only" in sys.argv:
        for role in "ABC":
            path = OUT / f"{role}.json"
            data = json.loads(path.read_text())
            data["terrain"] = terrain(data["context"]["lat"], data["context"]["lon"])
            path.write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=False))
        return
    streets = Streets()
    streets.apply_file(str(ROOT / "geo/south-fed-district-261118.osm.pbf"), locations=True)
    for role in "ABC":
        folder = ROOT / "results/maps" / role
        own, graph = folder / "own_grid.csv", folder / "graph7_numeric_grid.csv"
        metric = folder / "graph7_metrics.csv"
        data = {}
        for key, path, count in (("own", own, 2601), ("graph", graph, 1681)):
            records = rows(path)
            assert len(records) == count
            data[key] = [{k: round(float(v), 5) for k, v in row.items()} for row in records]
            x, y = ("X_m", "Y_m") if key == "own" else ("East_m", "North_m")
            assert len({(r[x], r[y]) for r in data[key]}) == count
        data["metrics"] = {k: float(v) for k, v in rows(metric)[0].items()}
        lat, lon, footprints, lines, names = features(role, streets)
        def compact(points):
            return [[round(float(x), 1), round(float(y), 1)] for x, y in points]
        data["context"] = {"lat": lat, "lon": lon,
                           "buildings": [compact(p) for p in footprints],
                           "lines": {k: [compact(p) for p in v] for k, v in lines.items()},
                           "names": [[n, compact([p])[0]] for n, p, length in sorted(names, key=lambda a: -a[2])[:30]]}
        data["terrain"] = terrain(lat, lon)
        data["sources"] = {str(p.relative_to(ROOT)): digest(p) for p in (own, graph, metric)}
        (OUT / f"{role}.json").write_text(json.dumps(data, separators=(",", ":"), ensure_ascii=False))

if __name__ == "__main__":
    main()
