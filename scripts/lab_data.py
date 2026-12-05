"""Export small, attributable snapshots for the interactive lab."""
import csv
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "rostov-radio-lab/public/data/lab/data.json"
paths = {
    **{f"{role}_{kind}": f"results/layers/{role}/{kind}.csv"
       for role in "ABC" for kind in ("passport", "coverage", "mc_statistics", "capacity", "budget_TR37910")},
    "b11": "results/plan/question_B11.csv",
    "arena": "results/special/arena.csv",
    "a5": "results/special/research_A_height_tilt.csv",
    "c4": "results/special/research_C_TDD.csv",
    "market_locations": "results/market/locations/service_landmarks.csv",
    "market_overlay": "results/market/locations/project_overlay.csv",
    "network": "results/plan/network_totals.csv",
}
data = {}
for key, relative in paths.items():
    with (ROOT / relative).open(encoding="utf-8-sig", newline="") as f:
        data[key] = {"source": relative, "rows": list(csv.DictReader(f))}
test = (ROOT / "results/test_example.txt").read_text(encoding="utf-8").splitlines()
data["tests"] = {"source": "results/test_example.txt", "rows": [s for s in test if s.startswith("OK")]}
OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":")), encoding="utf-8")
