"""Publish exact MATLAB scalar samples, over an authored geographic grid.

Run from any directory with Python + NumPy + Matplotlib + Pillow.
First argument is the temporary directory used by native_public_export.m.
This script never reads, crops or samples any screenshot or provider tile.
"""
import csv
import hashlib
import json
import sys
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import Circle
import numpy as np
from PIL import Image

SITE = Path(__file__).resolve().parents[1]
ROOT = SITE.parent
OUT = SITE / "public/data/native"
ACTIONS = ("coverage-ci", "sinr-ci", "coverage-lr", "sinr-lr")
GUARD_M = 350
M_PER_DEG = 111320


def sha(path):
    with path.open("rb") as f:
        d = hashlib.sha256()
        for b in iter(lambda: f.read(1 << 20), b""):
            d.update(b)
    return d.hexdigest()


def data(path):
    with path.open(newline="") as f:
        yield from csv.DictReader(f)


def xy(rows, lat0, lon0):
    return np.array([[(float(r["Longitude"])-lon0)*M_PER_DEG*np.cos(np.deg2rad(lat0)),
                      (float(r["Latitude"])-lat0)*M_PER_DEG] for r in rows])


def axis_text(ax, xmin, ymin, xmax, ymax):
    sx = xmin+100
    sy = ymin+110
    ax.plot([sx, sx+500], [sy, sy], color="#173141", lw=2, zorder=10)
    for v in [sx, sx+500]:
        ax.plot([v, v], [sy-22, sy+22], color="#173141", lw=1.5, zorder=10)
    ax.text(sx+250, sy+32, "500 м", ha="center", va="bottom", color="#173141", fontsize=9)
    ax.annotate("С", (xmax-130, ymax-95), (xmax-130, ymax-335), ha="center",
                color="#173141", arrowprops={"arrowstyle": "-|>", "color": "#173141"})


def draw(role, action, col, vals, points, loc, bounds, dst, meta):
    fig, ax = plt.subplots(figsize=(11, 8.6), dpi=150)
    fig.patch.set_facecolor("#ffffff")
    ax.set_facecolor("#edf4f6")
    xmin, xmax, ymin, ymax = bounds
    ax.set(xlim=(xmin, xmax), ylim=(ymin, ymax), aspect="equal")
    ax.grid(color="#b4c6cc", linewidth=.65, linestyle="--", alpha=.85)
    ax.set_axisbelow(True)
    ax.set_xlabel("Восток от центра района, м")
    ax.set_ylabel("Север от центра района, м")
    ax.tick_params(labelsize=9)
    for e, n in loc:
        ax.add_patch(Circle((e, n), meta["max_range_m_per_site"], fill=False,
                            color="#8f9ea5", linewidth=.7, alpha=.7, zorder=2))
    ci = action.endswith("-ci")
    power = col == "Power"
    vmin, vmax = (-120, -40) if power else (-5, 20)
    units = "дБм" if power else "дБ"
    # Native precision is retained in the CSV; visualization does not
    # triangulate/smooth/mask/fill or discard any coordinates.
    h = ax.scatter(*points.T, c=vals, s=12, cmap="turbo",
                   vmin=vmin, vmax=vmax, linewidths=0, zorder=3)
    ax.scatter(*loc.T, s=29, c="#102b37", marker="^", edgecolors="white",
               linewidths=.7, zorder=5, label="19 проектных сайтов")
    bar = fig.colorbar(h, ax=ax, pad=.025, fraction=.043, extend="both")
    bar.set_label(f"{'Мощность' if power else 'SINR'}, {units}")
    bar.ax.tick_params(labelsize=9)
    ax.legend(loc="upper left", framealpha=.95, fontsize=9)
    axis_text(ax, xmin, ymin, xmax, ymax)
    model = "Close-in" if ci else "Longley–Rice"
    fig.suptitle(f"{role} · {model} · {'Уровень сигнала' if power else 'Полная совмещённая интерференция — SINR'}",
                 fontsize=17, weight="bold", y=.96, color="#193441")
    ax.set_title(f"MATLAB R2024a: {'coverage()' if power else 'sinr()'} · "
                 f"{meta['frequency_Hz']/1e6:g} МГц · {len(points):,} отсчётов · "
                 f"Resolution={meta['resolution_m']} м", fontsize=10, pad=12)
    fig.text(.5, .046,
             "Исходные координаты WGS84 → локальные метры · серые окружности: MaxRange 1 км на сайт\n"
             "Нейтральная координатная сетка без картографических тайлов · SRTM для расчёта · не снимок интерфейса",
             fontsize=9, color="#364f58", ha="center")
    fig.subplots_adjust(left=.11, right=.9, top=.86, bottom=.14)
    fig.canvas.draw()
    w, h_px = fig.canvas.get_width_height()
    rgba = np.asarray(fig.canvas.buffer_rgba()).copy()
    Image.fromarray(rgba).convert("RGB").save(dst, "WEBP", lossless=True, method=5)
    plt.close(fig)
    return list((w, h_px))


def main(scratch):
    manifest = {
        "kind": "scalar propagationData from native MATLAB R2024a coverage/sinr; independent public rendering",
        "not_ui_screenshot": True,
        "basemap": {"kind": "authored neutral local coordinate graticule",
                    "attribution": "No third-party tile imagery or cartographic pixels"},
        "terrain": {"source": "AWS Skadi N47E039.hgt; existing local DTED2 conversion",
                    "url": "https://s3.amazonaws.com/elevation-tiles-prod/skadi/N47/N47E039.hgt.gz",
                    "registration": "lab3_public_srtm",
                    "dted_sha256": sha(ROOT/"results/maps/terrain/N47E039.dt2")},
        "framing": "One shared panel extent per role, containing all observed sample coordinates and the entire union of the 19 nominal 1000 m horizontal site discs, with 350 m external padding.",
        "roles": {},
    }
    for role in "ABC":
        source = ROOT / "results/rev4/calibrated" / role
        out = OUT / role
        out.mkdir(parents=True, exist_ok=True)
        m = {a: json.loads((scratch/role/f"{a}.json").read_text()) for a in ACTIONS}
        lat, lon = m[ACTIONS[0]]["center_WGS84"]
        sites = list(data(source/"tx.csv"))
        loc = np.unique(xy(sites, lat, lon), axis=0)
        assert len(loc) == 19 and len(sites) == 57
        all_points = {a: list(data(scratch/role/f"{a}.csv")) for a in ACTIONS}
        coords = {a: xy(all_points[a], lat, lon) for a in ACTIONS}
        union = [min(loc[:, 0])-1000, max(loc[:, 0])+1000,
                 min(loc[:, 1])-1000, max(loc[:, 1])+1000]
        all_xy = np.vstack(list(coords.values()))
        domain = [min(union[0], float(all_xy[:, 0].min()))-GUARD_M,
                  max(union[1], float(all_xy[:, 0].max()))+GUARD_M,
                  min(union[2], float(all_xy[:, 1].min()))-GUARD_M,
                  max(union[3], float(all_xy[:, 1].max()))+GUARD_M]
        record = {"center_WGS84": [lat, lon], "extent_m_Emin_Emax_Nmin_Nmax": domain,
                  "union_bbox_m_Emin_Emax_Nmin_Nmax": union, "tx_count": 57,
                  "site_coordinates_WGS84": sorted({(float(x["Latitude"]), float(x["Longitude"])) for x in sites}),
                  "tx_csv_sha256": sha(source/"tx.csv"), "calibration_sha256": sha(source/"calibration.csv"),
                  "figures": {}}
        for a in ACTIONS:
            meta, rows, pts = m[a], all_points[a], coords[a]
            assert meta["center_WGS84"] == [lat, lon] and len(rows) == meta["sample_count"]
            col = meta["data_columns"][-1]
            vals = np.array([float(r[col]) for r in rows])
            assert np.isfinite(vals).all() and np.isfinite(pts).all()
            raw = out/f"{a}.csv"
            raw.write_bytes((scratch/role/f"{a}.csv").read_bytes())
            dst = out/f"{a}.webp"
            size = draw(role, a, col, vals, pts, loc, domain, dst, meta)
            record["figures"][a] = {
                "file": f"{role}/{a}.webp", "csv": f"{role}/{a}.csv",
                "webp_sha256": sha(dst), "csv_sha256": sha(raw), "size_px": size,
                "matlab_function": "coverage" if col == "Power" else "sinr",
                "count": len(rows), "model": meta["model"], "units": "dBm" if col == "Power" else "dB",
                "field": col, "frequency_Hz": meta["frequency_Hz"], "resolution_argument_m": meta["resolution_m"],
                "max_range_per_site_m": meta["max_range_m_per_site"],
                "min": float(vals.min()), "max": float(vals.max()),
                "receiver_gain_dB": meta["RxGainNet_dB"], "receiver_noise_dBm": meta["RxNoise_dBm"],
                "receiver_height_m": meta["RxAGL_m"], "engine": meta["engine"],
            }
        manifest["roles"][role] = record
    (OUT/"manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False)+"\n")
    print("Published 12 genuine MATLAB scalar-field panels, 12 unchanged scalar CSVs.")


if __name__ == "__main__":
    main(Path(sys.argv[1]))
