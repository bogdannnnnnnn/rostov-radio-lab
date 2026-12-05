#!/usr/bin/env python3
"""Publish exact saved chart samples, without re-running or fitting the models."""
import csv
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "rostov-radio-lab/public/data/rf"

def rows(path):
    with (ROOT / path).open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))

def main():
    official = {}
    for case in ("A_DL", "A_UL", "B_DL", "B_UL", "C_DL", "C_UL_cp", "C_UL_dft"):
        path = f"results/channel/official/{case}/curve.csv"
        official[case] = {"source": path, "rows": [{k: float(v) for k, v in r.items()} for r in rows(path)]}
    layer = {}
    for role in "ABC":
        layer[role] = {}
        for graph in (4, 5):
            path = f"results/rev4/layer_charts/source_{role}_graph{graph}.json"
            original = json.loads((ROOT / path).read_text())
            layer[role][str(graph)] = {"source": path, "axes": original["axes"]}
    manifest = json.loads((ROOT / "results/rev4/charts/manifest.json").read_text())
    data = {"official": official, "screening": rows("results/channel/official/screening.csv"),
            "comparison": {r: manifest["role_specific"][r]["measured_samples"] for r in "ABC"},
            "layer": layer, "hata": {r: rows(f"results/layers/{r}/hata_comparison.csv") for r in "ABC"},
            "duplex": {k: rows(f"results/layers/duplex/{k}.csv") for k in ("coverage", "comparison")}}
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "charts.json").write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False), encoding="utf-8")

if __name__ == "__main__":
    main()
