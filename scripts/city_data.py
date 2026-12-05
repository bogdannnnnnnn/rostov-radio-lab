#!/usr/bin/env python3
"""Rebuild compact map data from the laboratory outputs (requires pyproj).

Run from any directory with results/special/.arena_venv/bin/python
rostov-radio-lab/scripts/city_data.py.
"""
import csv
import hashlib
import json
from pathlib import Path
from pyproj import Transformer
import osmium
from shapely.geometry import LineString, Point, box

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "rostov-radio-lab/public/data/city"
sources = []

def load(path):
    p = ROOT / path
    sources.append(path)
    if p.suffix == ".csv":
        with p.open(encoding="utf-8-sig", newline="") as f:
            return list(csv.DictReader(f))
    return json.loads(p.read_text(encoding="utf-8"))

def save(name, value):
    (OUT / name).write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False))

OUT.mkdir(parents=True, exist_ok=True)
grid = load("geo/rostov-na-donu_grid.geojson")["features"]
rows = load("geo/rostov-na-donu_grid.csv")
meta = load("geo/metadata.json")
cells = [load(f"results/plan/refined_cells_year{year}.csv") for year in (0, 5)]
denom = sum(float(r["far"]) * float(r["area_km2"]) for r in rows)
for i, (f, r) in enumerate(zip(grid, rows)):
    f["properties"].update(id=i+1, area=float(r["area_km2"]),
        population=meta["population"] * float(r["far"]) * float(r["area_km2"]) / denom,
        demand=[cells[y][i] for y in range(2)])
city = {"grid": grid, "sites": [load(f"results/plan/refined_sites_year{year}.csv") for year in (0, 5)],
        "summary": load("results/plan/refined_summary.csv"),
        "classes": load("results/plan/refined_classes.csv"),
        "tornado": load("results/plan/refined_tornado.csv")}

# The separate reachability check routes the aggregate seed's demand through
# geographically reachable sites. It is not the geometry-free pooled bound.
reach = load("results/plan/reachability_cells.csv")
reach_summary = load("results/plan/reachability_summary.csv")
pooled_sites = load("results/plan/sites.csv")
assert len(pooled_sites) == 262
pooled_cells = [[{} for _ in grid] for _ in range(2)]
for r in reach:
    year = {0:0, 5:1}[int(r["year"])]
    index = int(r["grid_row"])-1
    direction = r["direction"]
    for field in ("offered", "served", "unserved"):
        pooled_cells[year][index][f"{field}_{direction}_Mbps"] = float(r[f"{field}_Mbps"])
assert all(len(cell) == 6 for year in pooled_cells for cell in year)
save("pooled.json", {"cells":pooled_cells, "summary":reach_summary, "sites_now":pooled_sites})

# Same PBF and OSM feature selection as reports/v4_geocarto.py, restricted
# to major roads and rivers to keep the interactive base legible and compact.
# Clip to the geographic frame (not the city boundary: the Don lies along it).
PBF = "geo/south-fed-district-261118.osm.pbf"
sources.append(PBF)
frame = box(39.395, 47.15, 39.865, 47.38)
class Context(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.lines = []
        self.places = []
    def node(self, n):
        if n.tags.get("place") not in ("city", "suburb"): return
        if not n.location.valid() or not frame.covers(Point(n.location.lon, n.location.lat)): return
        name = n.tags.get("name:ru") or n.tags.get("name")
        if name: self.places.append([name, round(n.location.lon, 6), round(n.location.lat, 6), n.tags.get("place")])
    def way(self, w):
        road = w.tags.get("highway") in ("motorway", "trunk", "primary", "secondary", "motorway_link", "trunk_link", "primary_link")
        water = w.tags.get("waterway") in ("river", "canal")
        if not (road or water): return
        try: points = [(n.lon, n.lat) for n in w.nodes]
        except osmium.InvalidLocationError: return
        if len(points)<2 or not any(39.395 <= x <= 39.865 and 47.15 <= y <= 47.38 for x,y in points): return
        geom = LineString(points).intersection(frame).simplify(.00012, preserve_topology=False)
        parts = [geom] if geom.geom_type == "LineString" else list(getattr(geom, "geoms", []))
        for part in parts:
            if part.geom_type == "LineString" and len(part.coords)>1:
                self.lines.append(["water" if water else "road", [[round(x,6),round(y,6)] for x,y in part.coords], w.tags.get("name:ru") or w.tags.get("name") or ""])
context = Context()
context.apply_file(str(ROOT / PBF), locations=True)
city["context"] = {"lines": context.lines, "places": context.places}
save("city.json", city)

facts = load("results/special/arena_geometry_facts.json")
geometry = load("results/special/arena_actual_geometry.geojson")["features"]
transformer = Transformer.from_crs(4326, 32637, always_xy=True)
ox, oy = transformer.transform(*facts["center_lon_lat"])
def project_coords(coords):
    if isinstance(coords[0], (float, int)):
        x, y = transformer.transform(*coords[:2])
        return [round(x-ox, 3), round(y-oy, 3)]
    return [project_coords(c) for c in coords]
for f in geometry:
    f["geometry"]["coordinates"] = project_coords(f["geometry"]["coordinates"])
meshes = [load(f"results/special/{name}.csv") for name in [
    "arena_support_mesh_2", "arena_support_mesh_4",
    "arena_local_support_mesh_4", "arena_local_support_mesh_8",
    "arena_mesh_Distributed_LTE", "arena_mesh_N78_microsectors"]]
assert all(len(m) == len(meshes[0]) for m in meshes)
for group in zip(*meshes):
    assert len({(r["X_m"], r["Y_m"]) for r in group}) == 1
arena = {"geometry": geometry, "facts": facts, "mesh": [
    [float(g[0]["X_m"]), float(g[0]["Y_m"]), float(g[0]["DemandUE"])] +
    [float(r["AdmittedUE"]) for r in g[:4]] +
    [float(r[k]) for r in g[4:] for k in ("DL_SINR_dB", "UL_SINR_dB")]
    for g in zip(*meshes)],
    "heads": load("results/special/arena_heads_4.csv"),
    "local4": load("results/special/arena_local_support_nodes_4.csv"),
    "local7": load("results/special/arena_local_support_nodes_8.csv"),
    "budgets": load("results/rev4/arena_budgets/final_project.csv")}
save("arena.json", arena)
save("sources.json", {p: hashlib.sha256((ROOT / p).read_bytes()).hexdigest() for p in sources})
