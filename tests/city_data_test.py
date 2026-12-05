"""Focused integrity checks for the published interactive data."""
import json
import csv
import unittest
from pathlib import Path

DATA = Path(__file__).resolve().parents[1] / "public/data/city"

class CityDataTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.city = json.loads((DATA / "city.json").read_text())
        cls.arena = json.loads((DATA / "arena.json").read_text())

    def test_city_grid_and_population(self):
        grid = self.city["grid"]
        self.assertEqual(len(grid), 1593)
        self.assertAlmostEqual(sum(f["properties"]["population"] for f in grid), 1143123)
        self.assertEqual(len(self.city["sites"][0]), 525)
        self.assertEqual(len(self.city["sites"][1]), 563)
        self.assertEqual(len({r["factor"] for r in self.city["tornado"]} - {"base"}), 6)
        context = self.city["context"]
        self.assertGreater(sum(line[0] == "road" for line in context["lines"]), 100)
        self.assertTrue(any(line[0] == "water" and line[2] == "Дон" for line in context["lines"]))
        self.assertTrue(any(place[0] == "Ростов-на-Дону" for place in context["places"]))

    def test_arena_independent_solves(self):
        mesh = self.arena["mesh"]
        self.assertEqual(len(mesh), 2054)
        self.assertEqual(len({r["Node"] for r in self.arena["heads"]}), 43)
        self.assertEqual(len(self.arena["local4"]), 4)
        self.assertEqual(len(self.arena["local7"]), 7)
        for column, target in [(3,2239.933902), (4,2250), (5,2245.269871), (6,2250)]:
            self.assertAlmostEqual(sum(r[column] for r in mesh), target, places=4)
        self.assertEqual(sum(r[5] < r[2]-1e-6 for r in mesh), 6)
        self.assertEqual(sum(r[6] < r[2]-1e-6 for r in mesh), 0)
        self.assertTrue(all(len(r) == 11 for r in mesh))

    def test_pooled_reachability_and_locations(self):
        pooled = json.loads((DATA / "pooled.json").read_text())
        root = Path(__file__).resolve().parents[2]
        with (root / "results/plan/sites.csv").open() as f:
            sites = list(csv.DictReader(f))
        self.assertEqual(pooled["sites_now"], sites)
        self.assertEqual(len(sites), 262)
        self.assertNotIn("sites_year5", pooled)
        for year, target_dl, target_ul in [(0,13399.5188514744,873.818127622679),(1,31799.0765429651,1480.48427962495)]:
            cells = pooled["cells"][year]
            self.assertEqual(len(cells),1593)
            for direction, target in [("DL",target_dl),("UL",target_ul)]:
                self.assertAlmostEqual(sum(c[f"unserved_{direction}_Mbps"] for c in cells),target,places=6)
                summary=next(r for r in pooled["summary"] if int(r["year"])==(5 if year else 0) and r["direction"]==direction)
                for field in ("offered","served","unserved"):
                    self.assertAlmostEqual(sum(c[f"{field}_{direction}_Mbps"] for c in cells),float(summary[f"{field}_Mbps"]),places=6)

if __name__ == "__main__":
    unittest.main()
