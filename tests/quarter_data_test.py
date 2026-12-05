import importlib.util
import math
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "scripts/quarter_data.py"
spec = importlib.util.spec_from_file_location("quarter_data", SCRIPT)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class QuarterDataTest(unittest.TestCase):
    def test_full_capture_and_extent(self):
        data = module.build()
        self.assertEqual(len(data["buildings"]), 115)
        self.assertEqual(len(data["receivers"]), 81)
        self.assertEqual(len({b["id"] for b in data["buildings"]}), 115)
        (west, south), (east, north) = data["extent"]
        for point in [p for b in data["buildings"] for p in b["points"]] + [r["xy"] for r in data["receivers"]]:
            self.assertTrue(west - .01 <= point[0] <= east + .01)
            self.assertTrue(south - .01 <= point[1] <= north + .01)
        self.assertTrue(west < 0 < east and south < 0 < north)

    def test_missing_and_signed_difference(self):
        data = module.build()
        self.assertEqual(sum(r["sbr"] is None for r in data["receivers"]), 7)
        for r in data["receivers"]:
            if r["rays"] == 0:
                self.assertIsNone(r["sbr"])
                self.assertIsNone(r["delta"])
            else:
                self.assertTrue(math.isclose(r["sbr"] - r["uma"], r["delta"], abs_tol=1e-9))


if __name__ == "__main__":
    unittest.main()
