#!/usr/bin/env python3
"""Original educational plate from the public OSM derivative and saved MATLAB rays.

No map tiles, imagery or pixels from the native viewer are used.
"""
import hashlib
import json
import math
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import Polygon
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "rostov-radio-lab/public/data/quarter"
OUT = DATA / "ray-plate.webp"
META = DATA / "ray-plate.json"


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def project(x, y, z=0):
    # Oblique local-metre view. Heights are intentionally exaggerated and labelled.
    return (0.78 * x - 0.45 * y, 0.36 * x + 0.38 * y + 2.0 * z)


def main():
    qpath, rpath, csvpath, osmpath = [DATA / name for name in
                                     ("quarter.json", "rays.json", "raytracing_block.csv", "rostov_block.osm")]
    q, rays = (json.loads(p.read_text()) for p in (qpath, rpath))
    assert rays["version"] == 1 and rays["origin"] == q["origin"]
    assert rays["provenance"]["sourceOsmSha256"] == sha(osmpath)
    assert rays["provenance"]["quarterJsonSha256"] == sha(qpath)
    assert rays["provenance"]["publicCsvSha256"] == sha(csvpath)
    rx = next(r for r in rays["receivers"] if r["index"] == 0)
    paths = rx["paths"]
    assert len(q["buildings"]) == 115 and len(paths) == 12 and q["receivers"][0]["rays"] == 12
    assert abs(rx["lat"] - q["receivers"][0]["lat"]) < 1e-8
    assert abs(rx["lon"] - q["receivers"][0]["lon"]) < 1e-8
    for path in paths:
        assert len(path["vertices"]) == len(path["interactionTypes"]) + 2
        assert all(len(v) == 3 and all(math.isfinite(n) for n in v) for v in path["vertices"])
    candidates = [i for i, p in enumerate(paths)
                  if "Reflection" in p["interactionTypes"] and "Diffraction" in p["interactionTypes"]]
    # Prefer the genuine path with interaction points furthest from both terminals,
    # so the markers remain legible; the path's vertices are never modified.
    highlight = max(candidates, key=lambda i: min(
        math.dist(v[:2], endpoint[:2])
        for v in paths[i]["vertices"][1:-1]
        for endpoint in (paths[i]["vertices"][0], paths[i]["vertices"][-1])))

    fig = plt.figure(figsize=(18, 11), dpi=100, facecolor="#f5f4ec")
    ax = fig.add_axes([.035, .12, .68, .69], facecolor="#e8eee4")
    ax.set_aspect("equal")
    ax.axis("off")
    bounds = q["extent"]
    corners = [[bounds[0][0], bounds[0][1]], [bounds[1][0], bounds[0][1]],
               [bounds[1][0], bounds[1][1]], [bounds[0][0], bounds[1][1]]]
    ax.add_patch(Polygon([project(*p) for p in corners], facecolor="#dfe9de",
                         edgecolor="#a4b8aa", linewidth=1.1))
    # The painter ordering controls occlusion only; the geometry is not altered.
    buildings = sorted(q["buildings"], key=lambda b: sum(p[0] + p[1] for p in b["points"]) / len(b["points"]), reverse=True)
    for b in buildings:
        points, h = b["points"], b["height"]
        base = [project(*p) for p in points]
        top = [project(*p, h) for p in points]
        for i in range(len(points)):
            j = (i + 1) % len(points)
            ax.add_patch(Polygon([base[i], base[j], top[j], top[i]],
                                 facecolor="#b6c8ba" if i % 2 else "#a5baac",
                                 edgecolor="#829c8c", linewidth=.38, zorder=2))
        ax.add_patch(Polygon(top, facecolor="#f7f8ee", edgecolor="#81998a", linewidth=.55, zorder=3))

    for i, path in enumerate(paths):
        pp = [project(*v) for v in path["vertices"]]
        ax.plot([p[0] for p in pp], [p[1] for p in pp],
                color="#ae4a2b" if i == highlight else "#cb8264",
                linewidth=2.5 if i == highlight else 1.05,
                alpha=1 if i == highlight else .7, zorder=5 if i == highlight else 4)
    chosen = paths[highlight]
    for vertex, kind in zip(chosen["vertices"][1:-1], chosen["interactionTypes"]):
        px, py = project(*vertex)
        if kind == "Reflection":
            ax.scatter([px], [py], marker="o", s=65, c="#f8f6e8", edgecolors="#a63e26", linewidths=1.7, zorder=7)
        elif kind == "Diffraction":
            ax.scatter([px], [py], marker="^", s=75, c="#a63e26", edgecolors="#fff8ee", linewidths=.9, zorder=7)
    tx = project(*chosen["vertices"][0])
    end = project(*chosen["vertices"][-1])
    ax.scatter(*tx, marker="*", s=200, color="#193f39", edgecolors="white", linewidths=.9, zorder=8)
    ax.scatter(*end, marker="o", s=90, color="#193f39", edgecolors="white", linewidths=1, zorder=8)
    ax.annotate("TX", tx, xytext=(9, 8), textcoords="offset points", color="#193f39", fontsize=12, weight="bold", zorder=9)
    ax.annotate("RX 01", end, xytext=(9, -17), textcoords="offset points", color="#193f39", fontsize=12, weight="bold", zorder=9)
    allpoints = [project(*p, z) for b in q["buildings"] for p in b["points"] for z in (0, b["height"])]
    allpoints += [project(*p) for path in paths for p in path["vertices"]]
    xs, ys = zip(*allpoints)
    ax.set_xlim(min(xs)-70, max(xs)+70)
    ax.set_ylim(min(ys)-75, max(ys)+75)

    # Two oriented horizontal 100 m references; the height scale is different.
    ax.annotate("", xy=project(-280, 250), xytext=project(-380, 250),
                arrowprops=dict(arrowstyle="-|>", color="#254d42", lw=1.5))
    ax.annotate("", xy=project(-380, 350), xytext=project(-380, 250),
                arrowprops=dict(arrowstyle="-|>", color="#254d42", lw=1.5))
    x, y = project(-280, 250); ax.text(x+4, y-12, "В · 100 м", fontsize=10, color="#254d42")
    x, y = project(-380, 350); ax.text(x-55, y+5, "С · 100 м", fontsize=10, color="#254d42")

    ink, muted = "#193f39", "#637b70"
    fig.text(.055, .935, "РАДИОПЛАН  /  КВАРТАЛ C", color="#b65436", fontsize=11, weight="bold")
    fig.text(.055, .875, "Как проходят лучи", color=ink, fontsize=32, weight="bold")
    fig.text(.055, .835, "Учебная объёмная визуализация расчёта MATLAB SBR", color=muted, fontsize=15)
    fig.text(.745, .77, "ОДНА ТОЧКА ПРИЁМА", color="#ad543a", fontsize=11, weight="bold")
    fig.text(.745, .71, "12 лучей", color=ink, fontsize=27, weight="bold")
    fig.text(.745, .67, "RX 01 · 47.2332445° с. ш.", color=ink, fontsize=13)
    fig.text(.745, .64, "39.7008445° в. д.", color=ink, fontsize=13)
    fig.text(.745, .60, "Все 12 сохранённых траекторий\nпоказаны тонкими линиями.\nОдин путь выделен для чтения.", color=muted, fontsize=12, linespacing=1.6, va="top")
    fig.text(.745, .45, "УСЛОВНЫЕ ОБОЗНАЧЕНИЯ", color=ink, fontsize=11, weight="bold")
    fig.text(.745, .405, "★  Передатчик   ●  Приёмник", color=ink, fontsize=13)
    fig.text(.745, .365, "▲  Дифракция    ○  Отражение", color="#a63e26", fontsize=13)
    fig.text(.745, .325, "━━  Выделенный путь", color="#a63e26", fontsize=13)
    fig.text(.745, .285, "Контуры зданий · OpenStreetMap\nВысота: OSM height; иначе этажи × 3 м\nили условные 9 м.", color=muted, fontsize=11, linespacing=1.6, va="top")
    fig.text(.055, .072, "Схема, не карта покрытия. Косая проекция: вертикальная координата показана с коэффициентом ×2.", color=ink, fontsize=11)
    fig.text(.055, .043, "© участники OpenStreetMap, ODbL 1.0 · вычисленные лучи MATLAB SBR · рельеф отключён · не полевые измерения", color=muted, fontsize=10)
    # Pillow writes an original raster from this vector drawing, never a native-viewer capture.
    fig.canvas.draw()
    image = Image.frombuffer("RGBA", fig.canvas.get_width_height(), fig.canvas.buffer_rgba(), "raw", "RGBA", 0, 1).convert("RGB")
    image.save(OUT, "WEBP", lossless=True, method=6)
    plt.close(fig)
    metadata = {
        "title": "Учебная объёмная визуализация расчёта MATLAB SBR",
        "generator": "rostov-radio-lab/scripts/quarter_plate.py",
        "image": OUT.name, "imageSha256": sha(OUT), "dimensions": [1800, 1100],
        "receiver": {"index": 0, "latitude": rx["lat"], "longitude": rx["lon"], "pathCount": len(paths)},
        "receiverCanonicalJsonSha256": hashlib.sha256(json.dumps(rx, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()).hexdigest(),
        "highlightedPathIndex": highlight,
        "highlightedInteractionTypes": chosen["interactionTypes"],
        "sourceHashesSha256": {p.name: sha(p) for p in (qpath, rpath, csvpath, osmpath)},
        "matlabSource": rays["provenance"]["sourceMat"],
        "matlabSourceSha256": rays["provenance"]["sourceMatSha256"],
        "generatorSha256": sha(Path(__file__)),
        "rayScope": rays["scope"], "origin": rays["origin"],
        "projection": "Oblique, local east/north metres; vertical coordinate ×2. Native geographic ray height unchanged.",
        "heightReference": rays["provenance"]["heightReference"],
        "osmAttribution": "© OpenStreetMap contributors",
        "osmLicense": "https://opendatacommons.org/licenses/odbl/1-0/",
        "imagery": "None. Original drawing generated from OSM polygons and exported MATLAB ray vertices.",
    }
    META.write_text(json.dumps(metadata, ensure_ascii=False, indent=2) + "\n")
    print(f"{OUT}: {metadata['imageSha256']} · RX 0, {len(paths)} rays")


if __name__ == "__main__":
    main()
