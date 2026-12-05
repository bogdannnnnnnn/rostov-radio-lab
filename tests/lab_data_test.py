import json
import unittest
from pathlib import Path

DATA = json.loads((Path(__file__).resolve().parents[1] / "public/data/lab/data.json").read_text())
EVIDENCE = json.loads((Path(__file__).resolve().parents[1] / "public/data/lab/evidence.json").read_text())


class LabDataTests(unittest.TestCase):
    def test_reference_log(self):
        self.assertEqual(len(DATA["tests"]["rows"]), 23)
        self.assertIn("8.572", DATA["tests"]["rows"][-1])

    def test_passports_and_forecast(self):
        self.assertEqual(DATA["B_passport"]["rows"][0]["band"], "B3")
        self.assertEqual(DATA["C_passport"]["rows"][0]["slotFormat"], "32")
        rows = DATA["b11"]["rows"]
        self.assertEqual([(r["year"], r["required_unique_sites"]) for r in rows], [("0", "262"), ("5", "396")])

    def test_market_sources_and_overlay(self):
        loc = DATA["market_locations"]["rows"]
        self.assertEqual(len(loc), 4)
        self.assertEqual(len({(r["lat"], r["lon"]) for r in loc}), 3)
        self.assertTrue(all(r["url"].startswith("https://") for r in loc))
        overlay = DATA["market_overlay"]["rows"]
        t2 = next(x for x in overlay if x["operator"].startswith("T2") and x["layer"] == "C")
        self.assertAlmostEqual(float(t2["distance_WGS84_geodesic_m"]), 1068.0721186855114)

    def test_evidence(self):
        self.assertEqual(len(EVIDENCE["tiles"]), 307)
        self.assertEqual(sum(t["tests"] for t in EVIDENCE["tiles"]), 779)
        self.assertAlmostEqual(sum(t["dl"] * t["tests"] for t in EVIDENCE["tiles"]) / 779, 57.1045994865)
        self.assertAlmostEqual(sum(t["ul"] * t["tests"] for t in EVIDENCE["tiles"]) / 779, 12.4515353017)
        self.assertEqual(sum(bool(c["panorama"]) for c in EVIDENCE["cells"]), 5)
        cell = next(c for c in EVIDENCE["cells"] if c["id"] == 406)
        self.assertEqual(cell["cls"], 1)
        self.assertAlmostEqual(cell["bcr"], .536321446895916)
        self.assertIsNone(cell["panorama"])


if __name__ == "__main__":
    unittest.main()
