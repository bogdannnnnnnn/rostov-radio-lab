"""Focused integrity checks for the published baseline used by Research."""
import csv
import json
import unittest
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "public/data/radio"
SOURCE = ROOT.parent / "results/radiomobile/brand"


class BaselineTest(unittest.TestCase):
    def test_native_assets_are_original(self):
        for link in ("DL", "UL"):
            self.assertEqual((DATA / f"{link}_mask.png").read_bytes(),
                             (SOURCE / f"native/A_{link}_mask.png").read_bytes())
            with zipfile.ZipFile(DATA / f"{link}_native_overlay.kmz") as kmz:
                self.assertTrue(any(name.endswith(".kml") for name in kmz.namelist()))
                self.assertTrue(any(name.endswith(".png") for name in kmz.namelist()))

    def test_directional_extract_and_medians(self):
        with (DATA / "directional_radii.csv").open(newline="") as f:
            rows = list(csv.DictReader(f))
        with (DATA / "directional_extract.csv").open(newline="") as f:
            extract = list(csv.DictReader(f))
        self.assertEqual(len(rows), 720)
        self.assertEqual(extract, [r for r in rows if int(r["azimuth_deg"]) % 30 == 0])
        summary = json.loads((DATA / "actual_summary.json").read_text())
        for link in ("DL", "UL"):
            values = sorted(float(r["first_outage_radius_from_200m_m"]) for r in rows if r["direction"] == link)
            self.assertEqual(len(values), 360)
            self.assertEqual((values[179] + values[180]) / 2, summary[link]["directional_first_outage_from_200m_p50_m"])
            self.assertEqual(summary[link]["export_width_height"], [400, 400])

    def test_comparison_grid_matches_published_results(self):
        directory = ROOT / "public/data/research"
        index = json.loads((directory / "index.json").read_text())
        grid = json.loads((directory / index["grid"]["path"]).read_text())
        self.assertEqual(index["schemaVersion"], 1)
        size = grid["width"] * grid["height"]
        self.assertIn("north to south", grid["order"])
        for link in ("DL", "UL", "twoWay"):
            band = grid["bands"][link]
            red = grid["redundancy"][link]
            self.assertEqual(len(band), size)
            for i, value in enumerate(band):
                if value == 255:
                    self.assertEqual((red["baseline"][i], red["roofs"][i], red["differenceCode"][i]), (-1, -1, 255))
                else:
                    self.assertIn(value, (0, 1, 2, 3))
                    self.assertEqual(red["differenceCode"][i], red["roofs"][i] - red["baseline"][i] + 3)
                    self.assertEqual(bool(value & 1), red["baseline"][i] > 0)
                    self.assertEqual(bool(value & 2), red["roofs"][i] > 0)
            change = next(x for x in index["changes"] if x["link"] == link)
            for code, key in ((0, "neitherCells"), (1, "lossCells"), (2, "gainCells"), (3, "bothCells")):
                self.assertEqual(band.count(code), change[key])
            self.assertEqual(sum(v != 255 for v in band), grid["effectiveCellCount"])
            for scenario in ("baseline", "roofs"):
                result = next(x for x in index["results"] if x["link"] == link and x["scenario"] == scenario)
                self.assertEqual(sum(v > 0 and v != 255 for v in red[scenario]), result["coveredCells"])
                for n in range(4):
                    self.assertEqual(red[scenario].count(n), result["passingSiteCountHistogram"][str(n)])
        self.assertEqual(len(index["sites"]), 6)
        self.assertEqual(len([s for s in index["sites"] if s["scenario"] == "roofs" and s["levels"] == 14]), 3)


if __name__ == "__main__":
    unittest.main()
