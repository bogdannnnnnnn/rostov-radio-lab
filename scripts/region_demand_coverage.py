#!/usr/bin/env python3
"""Rebuild the demand plan's LTE B20 coverage offline, without changing its sites.

Run from the web repository with the GIS/RF environment used by region_coverage.py.
The optional geometry experiment is a deployed baseline check, not an RF input.
"""

import hashlib
import json
from pathlib import Path

import numpy as np

import region_coverage as rf


OUT = rf.OUT.parent / "demand"
DEPLOYED_GRID_SHA = "0881545b3ac99d32080fb310a49450fc53ae3bafd4ec1fcc4ec925c679050546"
DIRECTIONS = ("DL", "UL", "twoWay")
LEGEND = dict(baseDL=1, baseUL=2, baseTwoWay=4,
              forecastDL=8, forecastUL=16, forecastTwoWay=32, outside=255)
VALID = [0, 1, 2, 3, 7]


def scenario(count, bits):
    return {"count": count, **{
        key: dict(rasterCovered=int(np.count_nonzero(bits & (1 << j))),
                  rasterUncovered=int(np.count_nonzero((bits & (1 << j)) == 0)))
        for j, key in enumerate(DIRECTIONS)
    }}


def station(row):
    assert row["h"] in rf.H and row["azimuths"] == rf.AZ
    xy = np.array([row["e"], row["n"]], dtype=float)
    assert np.all(np.isfinite(xy))
    # Only layer A (B20) is in this calculation; B/C upgrades do not affect it.
    return xy, row["h"], (True, False, False), row["added"]


def examples(xy, flat, classes, base, forecast, mb, mf, cols, added_rows, sites, rad, mapl, dem):
    """Keep 3 spatially distributed raster witnesses of each coverage outcome."""
    groups = (("newly-served", ((base & 4) == 0) & ((forecast & 4) != 0)),
              ("remains-uncovered", (forecast & 4) == 0))
    result = []
    for kind, keep in groups:
        # Prefer finite margins for both scenarios, especially finite negative
        # margins for misses. -inf is exported as null (no radius-eligible link).
        complete_margins = np.isfinite(mb).all(axis=1) & np.isfinite(mf).all(axis=1)
        candidates = np.flatnonzero(keep & complete_margins)
        if len(candidates) < 3:
            candidates = np.flatnonzero(keep & np.isfinite(mf[:, 2]))
        if len(candidates) < 3:
            candidates = np.flatnonzero(keep)
        assert len(candidates) >= 3, f"Insufficient {kind} raster witnesses"
        for i in candidates[np.linspace(0, len(candidates)-1, 3, dtype=int)]:
            row, col = divmod(int(flat[i]), cols)
            lon, lat = rf.TO_WGS.transform(*(xy[i] + rf.ORIGIN))
            witness = dict(kind=kind, row=row, col=col, e=float(xy[i, 0]), n=float(xy[i, 1]),
                           lon=lon, lat=lat, receiverClass=int(classes[i])+1,
                           baseBits=int(base[i]), forecastBits=int(forecast[i]))
            for label, m in (("baseMarginsDb", mb[i]), ("forecastMarginsDb", mf[i])):
                witness[label] = {key: float(val) if np.isfinite(val) else None
                                  for key, val in zip(DIRECTIONS, m)}
            if kind == "newly-served":
                bits, margins = rf.terrain_audit(xy[i:i+1], classes[i:i+1], sites,
                                                  rad, mapl, dem, by_site=True)
                site = int(np.argmax(margins[:, 2]))
                assert bits[site] & 4 and np.isclose(margins[site, 2], mf[i, 2], rtol=0, atol=1e-10)
                witness["newServingSiteId"] = added_rows[site]["id"]
            result.append(witness)
    return result


def main():
    demand_path = OUT / "plan.json"
    deployed_path = rf.OUT / "plan.json"
    demand = json.loads(demand_path.read_bytes())
    deployed = json.loads(deployed_path.read_bytes())
    assert (demand["version"], demand["kind"], demand["epsg"]) == (1, "demand", 32637)
    origin = rf.ORIGIN.astype(int).tolist()
    assert demand["originUTM"] == deployed["originUTM"] == origin
    rows = demand["sites"]
    base_rows = [s for s in rows if "A" in s["layersNow"]]
    new_rows = [s for s in rows if "A" in s["layersForecast"] and "A" not in s["layersNow"]]
    assert len(rows) == 563 and len(base_rows) == 525 and len(new_rows) == 38
    assert all(not s["added"] and "A" in s["layersForecast"] for s in base_rows)
    assert all(s["added"] for s in new_rows)
    assert len({s["id"] for s in rows}) == len({(s["e"], s["n"]) for s in rows}) == len(rows)
    comparison = [s for s in deployed["sites"] if not s["added"] and s["A"]]
    assert len(comparison) == len(base_rows)
    assert all(all(a[k] == b[k] for k in ("id", "e", "n", "h", "azimuths"))
               for a, b in zip(base_rows, comparison)), "Demand B20 base is not the deployed base"

    grid_ref = deployed["grid"]
    deployed_grid = rf.OUT / grid_ref["url"]
    assert rf.digest(deployed_grid) == DEPLOYED_GRID_SHA
    deployed_plan_sha = rf.digest(deployed_path)
    assert deployed_plan_sha == demand["sourceSha256"][str(deployed_path.relative_to(rf.ROOT))]
    assert grid_ref["legend"] == dict(baseDL=1, baseUL=2, baseTwoWay=4, completeDL=8,
                                      completeUL=16, completeTwoWay=32, outside=255)
    source_sha = {str(p.relative_to(rf.ROOT)): rf.digest(p)
                  for p in (rf.GRID, rf.BOUNDARY, rf.BUDGET, rf.DEM)}
    assert all(sha == deployed["sourceSha256"][key] for key, sha in source_sha.items())
    cells, cell_classes, _, municipality, _, _ = rf.source_geometry()
    receivers, (west, south, cols, rows_count) = rf.grid(municipality.bounds, rf.STEP)
    registration = dict(cols=cols, rows=rows_count, west=west, south=south, step=rf.STEP,
                        encoding="row-south-to-north-u8", registration="lower-left-edge; pixel center +step/2")
    assert all(grid_ref[k] == v for k, v in registration.items())
    classes = rf.assign(receivers, municipality, cells, cell_classes)
    inside = classes >= 0
    assert int(inside.sum()) == deployed["evidence"]["rasterMunicipalSamples"] == 889481
    reference = np.fromfile(deployed_grid, dtype=np.uint8)
    assert len(reference) == len(receivers) == cols*rows_count
    assert np.array_equal(reference != 255, inside)
    xy, ct = receivers[inside], classes[inside]

    mapl = np.array([[float(r["MAPL_"+j+"_dB"]) for j in ("DL", "UL")] for r in rf.read_csv(rf.BUDGET)])
    rad = rf.radius_table(mapl)
    dem = rf.load_dem()
    old_sites, new_sites = list(map(station, base_rows)), list(map(station, new_rows))
    print("Terrain-aware audit: 525 existing B20 sites", flush=True)
    base, mb = rf.terrain_audit(xy, ct, old_sites, rad, mapl, dem)
    assert np.array_equal(base, reference[inside] & 7), "Recalculated base bits differ from deployment"
    print("Deployed low bits match; terrain-aware audit: 38 new B20 sites", flush=True)
    added, ma = rf.terrain_audit(xy, ct, new_sites, rad, mapl, dem)
    # The engine computes same-site per link before the union, not DL_any & UL_any.
    forecast, mf = base | added, np.maximum(mb, ma)
    assert all(np.isin(v, VALID).all() for v in (base, added, forecast))
    assert np.array_equal(forecast & base, base)
    for bits, margins in ((base, mb), (forecast, mf)):
        assert all(np.array_equal((bits & (1 << j)) != 0, margins[:, j] >= 0) for j in range(3))

    raster = np.full(cols*rows_count, 255, np.uint8)
    raster[inside] = base | (forecast << 3)
    payload = raster.tobytes()
    a, b = scenario(len(old_sites), base), scenario(len(old_sites)+len(new_sites), forecast)
    delta = {key: b[key]["rasterCovered"]-a[key]["rasterCovered"] for key in DIRECTIONS}
    meta = dict(version=1, kind="demand-coverage", epsg=32637, originUTM=origin,
                grid=dict(url="coverage.bin", **registration, legend=LEGEND),
                scenarios=dict(base=a, forecast=b), deltaRasterCovered=delta,
                rasterMunicipalSamples=len(xy), band="LTE B20",
                parameters=dict(frequenciesGHz=dict(zip(DIRECTIONS[:2], rf.F)),
                                targetMbps=dict(DL=2, UL=0.256), maplDb=mapl.tolist(),
                                passingMarginDb=0, ueHeightM=1.5, siteHeightsAglM=rf.H,
                                sectorEnvelopePenaltyDb=rf.PENALTY,
                                terrainProfileStepMaxM=rf.PROFILE_STEP,
                                method="TR 38.901 NLOS and FSPL + worst sampled knife edge (maximum loss); "
                                       "SRTM N47E039 1 arc-second, bilinear; DL+UL must pass on the same site",
                                marginNull="No radius-eligible link in this direction or for same-site two-way"),
                samples=examples(xy, np.flatnonzero(inside), ct, base, forecast, mb, mf, cols,
                                 new_rows, new_sites, rad, mapl, dem),
                provenance=dict(demandPlanSha256=rf.digest(demand_path),
                                rfEngine="scripts/region_coverage.py",
                                rfEngineSha256=rf.digest(Path(rf.__file__)),
                                deployedBasePlanSha256=deployed_plan_sha,
                                deployedBaseGridSha256=DEPLOYED_GRID_SHA,
                                baseBitsIdenticalToDeployed=True,
                                sourceSha256=source_sha,
                                coverageBinSha256=hashlib.sha256(payload).hexdigest(),
                                coverageBinBytes=len(payload)))
    encoded = (json.dumps(meta, separators=(",", ":"), allow_nan=False) + "\n").encode()
    (OUT / "coverage.bin").write_bytes(payload)
    (OUT / "coverage.json").write_bytes(encoded)
    print(json.dumps(dict(scenarios=meta["scenarios"], deltaRasterCovered=delta, samples=meta["samples"],
                          coverageBinBytes=len(payload), coverageBinSha256=meta["provenance"]["coverageBinSha256"],
                          coverageJsonBytes=len(encoded), coverageJsonSha256=hashlib.sha256(encoded).hexdigest()),
                     indent=2))


if __name__ == "__main__":
    main()
