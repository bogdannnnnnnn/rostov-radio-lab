"""Verify exported numeric samples against their preserved source files."""
import csv
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "rostov-radio-lab/public/data/rf/charts.json"

class ChartSamples(unittest.TestCase):
    def test_official(self):
        data = json.loads(DATA.read_text())
        self.assertEqual(len(data["official"]), 7)
        for series in data["official"].values():
            with (ROOT / series["source"]).open() as f:
                original = list(csv.DictReader(f))
            self.assertEqual(len(original), len(series["rows"]))
            for source, exported in zip(original, series["rows"]):
                self.assertEqual(float(source["SNRdB"]), exported["SNRdB"])
                self.assertEqual(float(source["Goodputbps"]), exported["Goodputbps"])
                self.assertAlmostEqual(exported["ThroughputPercent"], 100 * exported["Goodputbps"] / exported["ConfiguredMaximumbps"])

    def test_original_cdf_and_path_loss(self):
        data = json.loads(DATA.read_text())
        for role in "ABC":
            for graph in ("4", "5"):
                item = data["layer"][role][graph]
                source = json.loads((ROOT / item["source"]).read_text())
                self.assertEqual(item["axes"], source["axes"])
                if graph == "5":
                    for axis in item["axes"]:
                        for line in axis["lines"]:
                            self.assertEqual(line["y"][-1], 1)
                            self.assertEqual(line["x"], sorted(line["x"]))

if __name__ == "__main__":
    unittest.main()
