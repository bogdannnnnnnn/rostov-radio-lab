#!/usr/bin/env python3
"""Reproduce the Role A Graph 6 DL planning field offline (Python stdlib only).

Run this script to regenerate the JSON, or pass --check to verify it byte for
byte. Both modes check the public A.json overlap; --reference-csv can also check
the original results/maps/A/own_grid.csv. Neither reference feeds the model.
"""

import argparse
import csv
from decimal import Decimal
import json
import math
from pathlib import Path


ATLAS = Path(__file__).resolve().parents[1] / "public" / "data" / "atlas"
OUTPUT = ATLAS / "A-footprint.json"

# coordinate_attestation.csv and suburban row of results/layers/A/coverage.csv
CENTER = (47.245548340225, 39.632857071467)
ISD_M = 1268.54795485449  # Layout uses 1.5 × the limiting (UL) radius, not DL.
STEP_M = 40
DISTANCE_DOMAIN_M = (10, 5000)  # TR 38.901 Table 7.4.1-1 RMa NLOS, horizontal

# Role A (lab3_role.m, bs_gain.m) and own-map geometry/morphology (lab3_maps.m).
F_GHZ, P_BS_DBM, BS_LOSS_DB, UE_LOSS_DB = 0.806, 46, 3, 1
BS_ELEMENTS, UE_RX = 16, 2
H_BS_M, H_UE_M, H_BUILDING_M, W_STREET_M = 35, 1.5, 10, 20
TILT_DEG, AZIMUTHS_DEG = 6, (30, 150, 270)

# DL sensitivity in budget_TR37910.csv already includes interference margin.
SENSITIVITY_DBM = Decimal("-98.5765051032412")
PLANNING_MARGIN_DB = Decimal("26.2772136647366")
THRESHOLD_DBM = float(SENSITIVITY_DBM + PLANNING_MARGIN_DB)
P_MAX_DBM = (P_BS_DBM - BS_LOSS_DB + 8 + 10 * math.log10(BS_ELEMENTS / 2)
             + 10 * math.log10(UE_RX / 2) - UE_LOSS_DB)

HEIGHT_DELTA_M = H_BS_M - H_UE_M
BREAKPOINT_M = 2 * math.pi * H_BS_M * H_UE_M * F_GHZ * 1e9 / 3e8
LOS_LOG_COEFF = min(0.03 * H_BUILDING_M**1.72, 10)
LOS_OFFSET = min(0.044 * H_BUILDING_M**1.72, 14.77)
LOS_LINEAR_COEFF = 0.002 * math.log10(H_BUILDING_M)
NLOS_LOG_COEFF = 43.42 - 3.1 * math.log10(H_BS_M)
NLOS_OFFSET = (
    161.04 - 7.1 * math.log10(W_STREET_M) + 7.5 * math.log10(H_BUILDING_M)
    - (24.37 - 3.7 * (H_BUILDING_M / H_BS_M)**2) * math.log10(H_BS_M)
    + 20 * math.log10(F_GHZ) - (3.2 * math.log10(11.75 * H_UE_M)**2 - 4.97)
)


def los_first(d3d):
    return (20 * math.log10(40 * math.pi * d3d * F_GHZ / 3)
            + LOS_LOG_COEFF * math.log10(d3d) - LOS_OFFSET + LOS_LINEAR_COEFF * d3d)


LOS_AT_BREAKPOINT_DB = los_first(BREAKPOINT_M)


def nlos(d3d):
    return NLOS_OFFSET + NLOS_LOG_COEFF * (math.log10(d3d) - 3)


def pl_rma(d2d):
    """Port of pl_rma.m; choose the LOS branch by 2D distance as in Graph 6."""
    d3d = math.hypot(d2d, HEIGHT_DELTA_M)
    los = (los_first(d3d) if d2d <= BREAKPOINT_M else
           LOS_AT_BREAKPOINT_DB + 40 * math.log10(d3d / BREAKPOINT_M))
    return max(los, nlos(d3d))


def ideal_radius():
    """Conservative upper bracket of the zero-attenuation planning radius."""
    # Each branch increases. At the 2D LOS breakpoint the NLOS term dominates
    # both one-sided LOS values, so the max is continuous and increasing there.
    d3d = math.hypot(BREAKPOINT_M, HEIGHT_DELTA_M)
    if not (20 + LOS_LOG_COEFF > 0 and LOS_LINEAR_COEFF >= 0 and NLOS_LOG_COEFF > 0
            and nlos(d3d) >= max(los_first(d3d), LOS_AT_BREAKPOINT_DB
                                 + 40 * math.log10(d3d / BREAKPOINT_M))):
        raise ValueError("RMa monotonicity check failed")
    # Sector attenuation is always <= 0 dB. If even Pmax - PL(d) is below
    # threshold, then every valid sector link at distance >= d fails.
    low, high = DISTANCE_DOMAIN_M
    if not P_MAX_DBM - pl_rma(low) > THRESHOLD_DBM > P_MAX_DBM - pl_rma(high):
        raise ValueError("Planning threshold is not bracketed in the RMa NLOS domain")
    while high - low > 1e-8:
        mid = (low + high) / 2
        if P_MAX_DBM - pl_rma(mid) >= THRESHOLD_DBM:
            low = mid
        else:
            high = mid
    return high


def hex_sites():
    """Two-ring hex_sites.m, central site first."""
    return [(0, 0)] + [
        (ISD_M * (q + r / 2), ISD_M * r * math.sqrt(3) / 2)
        for q in range(-2, 3)
        for r in range(-2, 3)
        if 0 < max(abs(q), abs(r), abs(-q - r)) <= 2
    ]


def best_at(x, y, sites):
    best, nearest = -math.inf, math.inf
    for sx, sy in sites:
        dx, dy = x - sx, y - sy
        distance = math.hypot(dx, dy)
        nearest = min(nearest, distance)
        if distance > DISTANCE_DOMAIN_M[1]:
            continue
        d = max(distance, DISTANCE_DOMAIN_M[0])
        bearing = math.degrees(math.atan2(dx, dy))
        # sector_gain.m: identical elevation for the site's three sectors, so
        # maximizing gain is equivalent to taking the smallest |azimuth error|.
        phi = min(abs((bearing - az + 180) % 360 - 180) for az in AZIMUTHS_DEG)
        elevation = math.degrees(math.atan(HEIGHT_DELTA_M / d))
        ah = min(12 * (phi / 70)**2, 25)
        av = min(12 * ((elevation - TILT_DEG) / 10)**2, 20)
        best = max(best, P_MAX_DBM - min(ah + av, 25) - pl_rma(d))
    if not math.isfinite(best):
        raise ValueError(f"No valid RMa NLOS candidate at ({x}, {y})")
    return best, nearest


def guarded_axis(coordinates, radius):
    low, high = min(coordinates) - radius, max(coordinates) + radius
    # Snap outward, then add a full lattice step on both sides.
    start = STEP_M * (math.floor(low / STEP_M) - 1)
    stop = STEP_M * (math.ceil(high / STEP_M) + 1)
    return range(start, stop + STEP_M, STEP_M), (low - start, stop - high)


def generate():
    sites = hex_sites()
    radius = ideal_radius()
    sx, sy = zip(*sites)
    xs, x_guard = guarded_axis(sx, radius)
    ys, y_guard = guarded_axis(sy, radius)
    power, passed, edges = [], [], []
    max_nearest = 0
    for y in ys:
        for x in xs:
            best, nearest = best_at(x, y, sites)
            power.append(best)
            max_nearest = max(max_nearest, nearest)
            if best >= THRESHOLD_DBM:
                passed.append((x, y))
            if x in (xs[0], xs[-1]) or y in (ys[0], ys[-1]):
                edges.append(best)
    if min(*x_guard, *y_guard) < STEP_M or max(edges) >= THRESHOLD_DBM:
        raise ValueError("Grid does not enclose the analytic bound with a blank guard")

    pass_x, pass_y = zip(*passed)
    data = {
        "version": 1,
        "center": CENTER,
        "origin": [xs[0], ys[0]],
        "width": len(xs),
        "height": len(ys),
        "stepM": STEP_M,
        "thresholdDbm": THRESHOLD_DBM,
        "idealRadiusM": math.ceil(radius * 1e6) / 1e6,
        "passBounds": [min(pass_x), max(pass_x), min(pass_y), max(pass_y)],
        "passCount": len(passed),
        "metadata": {
            "model": "Role A Graph 6 own DL, outdoor median suburban RMa NLOS; offline Python recomputation",
            "modelSources": ["lab3_maps.m:36-65", "pl_rma.m", "sector_gain.m", "hex_sites.m",
                             "bs_gain.m", "lab3_role.m", "lab3_map_roles.m"],
            "parameterSources": ["results/maps/A/coordinate_attestation.csv",
                                 "results/layers/A/budget_TR37910.csv",
                                 "results/layers/A/coverage.csv"],
            "overlapSource": "results/maps/A/own_grid.csv (public copy: data/atlas/A.json own)",
            "siteCount": len(sites),
            "sectorAzimuthsDeg": AZIMUTHS_DEG,
            "interSiteDistanceM": ISD_M,
            "frequencyMHz": 806,
            "sensitivityDbm": float(SENSITIVITY_DBM),
            "planningMarginDb": float(PLANNING_MARGIN_DB),
            "pMaxDbm": round(P_MAX_DBM, 12),
            "extentBasis": "Zero-attenuation Pmax minus monotonic RMa loss equals threshold; bounds enclose all site disks plus a 40 m guard.",
            "distanceDomainM": DISTANCE_DOMAIN_M,
            "distanceHandling": "Horizontal links below 10 m are clamped to 10 m; links beyond 5 km are omitted, not assumed absent. Every sample has a valid candidate.",
            "sourceBoundsM": [-1000, 1000, -1000, 1000],
            "encoding": "Nearest centi-dBm, west to east then south to north; passMask uses unrounded power >= threshold.",
            "scope": "DL received-power planning only; not MATLAB, Radio Mobile, UL, loaded SINR, or measured outdoor/indoor coverage.",
        },
        "powerCdbm": [round(best * 100) for best in power],
        "passMask": "".join("1" if best >= THRESHOLD_DBM else "0" for best in power),
    }
    stats = (f"extent [{xs[0]}, {xs[-1]}] × [{ys[0]}, {ys[-1]}] m; "
             f"{len(xs)}×{len(ys)} = {len(power)} samples; {len(passed)} pass, "
             f"pass bounds {data['passBounds']}\n"
             f"analytic radius upper bound {data['idealRadiusM']:.6f} m; "
             f"guards W/E/S/N: {', '.join(f'{v:.3f}' for v in (*x_guard, *y_guard))} m\n"
             f"peak {max(power):.6f} dBm; edge peak {max(edges):.6f} dBm, "
             f"0/{len(edges)} edge samples pass; farthest nearest site {max_nearest:.3f} m")
    return data, power, stats


def check_overlap(label, rows, data, power):
    expected = {(x, y) for y in range(-1000, 1001, STEP_M) for x in range(-1000, 1001, STEP_M)}
    xmin, ymin = data["origin"]
    errors = []
    for row in rows:
        x, y = float(row["X_m"]), float(row["Y_m"])
        expected.remove((x, y))
        i = int((y - ymin) / STEP_M) * data["width"] + int((x - xmin) / STEP_M)
        ref = float(row["Received_dBm"])
        error = abs(power[i] - ref)
        if not math.isfinite(error):
            raise ValueError(f"{label}: non-finite error at ({x}, {y})")
        errors.append(error)
    if expected or max(errors) > 0.006:
        raise ValueError(f"{label}: failed overlap ({len(expected)} missing, max {max(errors, default=math.inf):.9g} dB)")
    print(f"{label}: {len(errors)} points; max unrounded error {max(errors):.9g} dB")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="compare regenerated bytes without writing")
    parser.add_argument("--reference-csv", type=Path, help="also check the archived own_grid.csv")
    args = parser.parse_args()

    data, power, stats = generate()
    public = json.loads((ATLAS / "A.json").read_bytes())
    check_overlap("Public A.json own", public["own"], data, power)
    if args.reference_csv is not None:
        with args.reference_csv.open(newline="") as reference:
            check_overlap("Archived own_grid.csv", csv.DictReader(reference), data, power)
    encoded = (json.dumps(data, separators=(",", ":"), allow_nan=False) + "\n").encode("utf-8")
    if len(encoded) >= 1 << 20:
        raise ValueError("Footprint exceeds the 1 MiB size budget")
    if args.check:
        if OUTPUT.read_bytes() != encoded:
            raise SystemExit("A-footprint.json differs from regenerated data")
    else:
        OUTPUT.write_bytes(encoded)
    print(stats)
    print(f"{'Verified' if args.check else 'Wrote'} {OUTPUT.name}: {len(encoded):,} bytes")


if __name__ == "__main__":
    main()
