"""Verify exported grids, threshold metrics, orientation and fit-all bounds."""
import csv
import json
import math
import struct
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PUBLIC = ROOT / "rostov-radio-lab/public/data/atlas"

def csvrows(path):
    with path.open() as f:
        return list(csv.DictReader(f))

class AtlasDataTest(unittest.TestCase):
    def test_all_roles(self):
        for role in "ABC":
            with self.subTest(role=role):
                path = PUBLIC / f"{role}.json"
                self.assertLess(path.stat().st_size, 2_000_000)
                data = json.loads(path.read_text())
                folder = ROOT / "results/maps" / role
                for name, file, x, y, step, count in (
                    ("own", "own_grid.csv", "X_m", "Y_m", 40, 2601),
                    ("graph", "graph7_numeric_grid.csv", "East_m", "North_m", 50, 1681),
                ):
                    source = csvrows(folder / file)
                    actual = data[name]
                    self.assertEqual(len(actual), count)
                    self.assertEqual(len({(r[x], r[y]) for r in actual}), count)
                    self.assertEqual(sorted({r[x] for r in actual}), list(range(-1000, 1001, step)))
                    self.assertEqual(sorted({r[y] for r in actual}), list(range(-1000, 1001, step)))
                    # Check all values and source order, not only corners; north stays positive.
                    for a, s in zip(actual, source):
                        for k, v in s.items():
                            self.assertAlmostEqual(a[k], float(v), places=4)
                    for a in actual:
                        self.assertGreater(a["Latitude"] - data["context"]["lat"], -0.02)
                        self.assertEqual(math.copysign(1, a["Latitude"] - data["context"]["lat"]) if a[y] else 0,
                                         math.copysign(1, a[y]) if a[y] else 0)
                m = data["metrics"]
                for column, metric in (("CloseInFullSINR_dB", "CloseInFullAreaFraction"),
                                       ("ITMFullSINR_dB", "ITMFullAreaFraction"),
                                       ("CloseInLoadedSINR_dB", "CloseInLoadedAreaFraction"),
                                       ("ITMLoadedSINR_dB", "ITMLoadedAreaFraction")):
                    fraction = sum(r[column] >= m["RequiredSINR_dB"] for r in data["graph"]) / 1681
                    self.assertAlmostEqual(fraction, m[metric], places=7)
                # The square's half-cell and every outer site circle fit with margin.
                extent = max(1450, m["ISD_m"] * 2.9)
                self.assertGreater(extent, 1025)
                self.assertGreater(extent, 2 * m["ISD_m"] + m["ISD_m"] / 1.5)
                self.assertGreater(len(data["context"]["buildings"]), 0)
                self.assertGreater(len(data["context"]["lines"]["road"]), 0)
                hgt = (ROOT / "results/maps/terrain/N47E039.hgt").read_bytes()
                side = math.isqrt(len(hgt) // 2)
                self.assertEqual(len(data["terrain"]["values"]), 1681)
                for i in (0, 20, 840, 1660, 1680):
                    x, y = -1000 + (i % 41) * 50, -1000 + (i // 41) * 50
                    lat, lon = data["context"]["lat"], data["context"]["lon"]
                    col = round((lon + x / (111320 * math.cos(math.radians(lat))) - 39) * (side - 1))
                    row = round((48 - (lat + y / 111320)) * (side - 1))
                    self.assertEqual(data["terrain"]["values"][i], struct.unpack_from(">h", hgt, 2 * (row * side + col))[0])

    def test_native_domains_and_counts(self):
        manifest = json.loads((ROOT / "rostov-radio-lab/public/data/native/manifest.json").read_text())
        for role, info in manifest["roles"].items():
            lat, lon = info["center_WGS84"]
            xmin, xmax, ymin, ymax = info["extent_m_Emin_Emax_Nmin_Nmax"]
            for figure in info["figures"].values():
                records = csvrows(ROOT / "rostov-radio-lab/public/data/native" / figure["csv"])
                self.assertEqual(len(records), figure["count"])
                for row in records:
                    x = (float(row["Longitude"]) - lon) * 111320 * math.cos(math.radians(lat))
                    y = (float(row["Latitude"]) - lat) * 111320
                    self.assertTrue(xmin < x < xmax and ymin < y < ymax)

if __name__ == "__main__":
    unittest.main()
