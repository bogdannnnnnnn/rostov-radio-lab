#!/usr/bin/env python3
"""Rebuild the assignment's dry-land demand plan, not the cover-all experiment.

Run offline in the region-siting Python environment (including SciPy/HiGHS).
Only demand/plan.json and demand/sites.csv are written. No web runtime needed.
"""

import csv
import json
from copy import copy

import numpy as np
import shapely as sh
from scipy.optimize import linprog
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import breadth_first_order

import region_coverage as coverage
from region_siting import AXIS_M, SEPARATION_M, SHORE_CUTOFF, UTM_DP, WATER_HALO_M, minimum_spacing


ROOT = coverage.ROOT
SOURCE = ROOT / "results/plan"
OUT = coverage.OUT.parent / "demand"
COVER_PLAN = coverage.OUT / "plan.json"
CITY = coverage.WEB / "public/data/city/city.json"
ROLES, CLASSES, DIRECTIONS = "ABC", ("dense", "urban", "suburban", "rural"), ("DL", "UL")
SECTORS, LOAD, BASE, FORECAST = 3, .7, 525, 563
CELL_TOL = 1e-6  # Same material cell residual tolerance as the MATLAB summary.
SOLVE_TOL = 1e-8
PARITY_TOL = 1e-5


def array(rows, fields):
    return np.array([[float(r[key]) for key in fields] for r in rows])


def layers(row):
    return "".join(role for role in ROLES if row[role] == "1")


def coordinates(rows):
    return np.array(coverage.TO_UTM.transform(*array(rows, ("lon", "lat")).T)).T - coverage.ORIGIN


def distances(cells, sites):
    """Same 6,371 km sphere and haversine as lab3_plan_refine.m:161–165."""
    lat, lon = np.radians(cells[:, :, None]).transpose(1, 0, 2)
    slat, slon = np.radians(sites).T
    a = np.sin((lat-slat)/2)**2 + np.cos(lat)*np.cos(slat)*np.sin((lon-slon)/2)**2
    return 6371000 * 2 * np.arctan2(np.sqrt(a), np.sqrt(np.maximum(0, 1-a)))


def solve(cell, carrier, demand, cap):
    """Eliminate source/sink edge variables; one nonnegative flow per access edge."""
    nc, nk, ne = len(demand), len(cap), len(cell)
    heads = nc + carrier
    edge = np.arange(ne)
    lhs = coo_matrix((np.ones(2*ne), (np.r_[cell, heads], np.tile(edge, 2))),
                     shape=(nc+nk, ne)).tocsc()
    result = linprog(-np.ones(ne), A_ub=lhs, b_ub=np.r_[demand, cap],
                     bounds=(0, None), method="highs",
                     options={"primal_feasibility_tolerance": SOLVE_TOL,
                              "dual_feasibility_tolerance": SOLVE_TOL})
    assert result.success, result.message
    flow = result.x
    served, used = np.split(lhs @ flow, [nc])
    assert min(flow) >= -SOLVE_TOL and max(served-demand) <= SOLVE_TOL and max(used-cap) <= SOLVE_TOL
    assert abs(served.sum()-used.sum()) < PARITY_TOL
    assert abs(served.sum()+result.fun) < PARITY_TOL

    # Check the primal against an independent capacity upper bound: a cut obtained
    # by traversing the residual network. Access edge bounds are the cell demand.
    source, sink = nc+nk, nc+nk+1
    start = np.r_[np.full(nc, source), cell, nc + np.arange(nk)]
    end = np.r_[np.arange(nc), heads, np.full(nk, sink)]
    edge_cap, edge_flow = np.r_[demand, demand[cell], cap], np.r_[served, flow, used]
    forward = edge_cap-edge_flow > SOLVE_TOL
    backward = edge_flow > SOLVE_TOL
    r, c = np.r_[start[forward], end[backward]], np.r_[end[forward], start[backward]]
    graph = coo_matrix((np.ones(len(r)), (r, c)), shape=(sink+1, sink+1)).tocsr()
    side = np.zeros(sink+1, dtype=bool)
    side[breadth_first_order(graph, source, return_predecessors=False)] = True
    assert not side[sink]
    cut = edge_cap[side[start] & ~side[end]].sum()
    assert abs(cut-served.sum()) < PARITY_TOL
    residual = np.maximum(0, demand-served)
    summary = dict(offeredMbps=round(float(demand.sum()), 9),
                   servedMbps=round(float(served.sum()), 9),
                   unservedMbps=round(float(residual.sum()), 9),
                   unservedCellCount=int((residual > CELL_TOL).sum()),
                   unservedCellIds=(np.flatnonzero(residual > CELL_TOL)+1).tolist(),
                   maximumCellUnservedMbps=round(float(residual.max()), 9),
                   minCutMbps=round(float(cut), 9))
    return summary, side[:nc], side[nc:nc+nk]


def scenario(site_pos, flags, cell_pos, cls, demand, radii, sector_cap, area, weights):
    counts = flags.sum(axis=0).tolist()
    role, site = np.nonzero(flags.T)
    dist = distances(cell_pos, site_pos)
    access = dist[:, site] <= radii[role[None, :], cls[:, None]]
    cell, carrier = np.nonzero(access)
    gross = SECTORS * sector_cap[role]
    cap = LOAD * gross
    reach = {}
    for r, k in enumerate(ROLES):
        reached = access[:, role == r].any(axis=1)
        reach[k] = dict(reachedCentroids=int(reached.sum()), totalCentroids=len(area),
                        reachedPositiveDemandCentroids=int((reached & (weights > 0)).sum()),
                        areaFractionCentroidProxy=float(area[reached].sum()/area.sum()),
                        populationFractionCentroidProxy=float(weights[reached].sum()/weights.sum()))
    result = dict(count=len(site_pos), addedCount=len(site_pos)-BASE, layerCounts=dict(zip(ROLES, counts)),
                  sectorCounts={k: SECTORS*n for k, n in zip(ROLES, counts)}, reach=reach,
                  accessEdges=len(cell), carrierNodes=len(role))
    for d, key in enumerate(DIRECTIONS):
        flow, cut_cell_side, cut_carrier_side = solve(cell, carrier, demand[:, d], cap[:, d])
        result[key] = dict(flow,
                           grossCapacityMbps=float(gross[:, d].sum()),
                           usableCapacityMbps=float(cap[:, d].sum()),
                           meanUsableCapacityPerSiteMbps=float(cap[:, d].sum()/len(site_pos)))
        # A compact, explicit certificate when a small group of cells forms the bottleneck.
        leaves_cut = cut_cell_side[cell] & ~cut_carrier_side[carrier]
        if (0 < cut_cell_side.sum() <= 10 and cut_carrier_side.sum() <= 30
                and not (demand[cell[leaves_cut], d] > 0).any()):
            result[key]["bottleneck"] = dict(
                cellIds=(np.flatnonzero(cut_cell_side)+1).tolist(),
                offeredMbps=round(float(demand[cut_cell_side, d].sum()), 9),
                reachableCarrierCapacityMbps=round(float(cap[cut_carrier_side, d].sum()), 9),
                sourceCarriers=[dict(sourceSiteId=int(s+1), layer=ROLES[r])
                                for s, r in zip(site[cut_carrier_side], role[cut_carrier_side])])
    return result


def place_additions(land, base_xy, additions, grid_cells):
    original = coordinates(additions)
    stored = np.round(original, UTM_DP)
    assigned = np.array([int(s["grid_row"])-1 for s in additions])
    assert sh.contains(grid_cells[assigned], sh.points(original)).all()
    secured = list(base_xy)
    measures = land.measures(stored, check_wgs=True)
    good = land.compliant(measures)
    reasons = {}
    # Protect valid unshifted additions first, using stable source IDs to break
    # any separation conflict. A move can never displace a protected site.
    for i, xy in enumerate(stored):
        exact, published, axis, inside = (m[i] for m in measures)
        cause = []
        shore = min(exact, published)
        if shore == 0:
            cause.append("in-water-or-on-shore")
        elif shore < SHORE_CUTOFF:
            cause.append("inside-shore-clearance")
        if axis <= AXIS_M:
            cause.append("inside-river-axis-clearance")
        if not inside:
            cause.append("outside-municipality")
        assert bool(cause) == (not good[i])
        if minimum_spacing(np.array([*secured, xy]), land) < SEPARATION_M:
            cause.append("inside-site-separation")
        if not cause:
            secured.append(xy)
        else:
            reasons[i] = cause
    moves = []
    for i, cause in reasons.items():
        assigned_land = copy(land)
        # Both serialized coordinate representations must remain in the cell;
        # inset by a small guard to keep the nearest point safely inside.
        assigned_land.search = land.search.intersection(grid_cells[assigned[i]].buffer(-.02))
        xy = assigned_land.nearest(stored[i], secured)
        if xy is None:
            xy = land.nearest(stored[i], secured)
        assert xy is not None, additions[i]["site_id"]
        row = additions[i]
        old = original[i]
        stored[i] = xy
        secured.append(xy)
        lon, lat = land.wgs(xy)
        point_in_cell = bool(sh.contains(grid_cells[assigned[i]], sh.points(xy))
                             and sh.contains(grid_cells[assigned[i]], sh.points(land.roundtrip(xy))))
        moves.append(dict(id=f"demand-{int(row['site_id']):04d}", sourceSiteId=int(row["site_id"]),
                          cellId=assigned[i].item()+1, reason=cause, inAssignedCell=point_in_cell,
                          displacementM=round(float(np.linalg.norm(xy-old)), 3),
                          **{"from": dict(e=float(old[0]), n=float(old[1]),
                                          lat=float(row["lat"]), lon=float(row["lon"]),
                                          rawDisplayedAxisM=[round(float(t), 4) for t in land.measures(old)[:3]]),
                             "to": dict(e=float(xy[0]), n=float(xy[1]), lat=float(lat), lon=float(lon),
                                        rawDisplayedAxisM=[round(float(t), 4)
                                                           for t in land.measures(xy, check_wgs=True)[:3]])}))
    return stored, moves


def run():
    site_inputs = [SOURCE / f"refined_sites_year{year}.csv" for year in (0, 5)]
    cell_inputs = [SOURCE / f"refined_cells_year{year}.csv" for year in (0, 5)]
    grid_csv = coverage.GRID.with_suffix(".csv")
    audit_file, summary_file, reach_file = (
        SOURCE / f"refined_{name}.csv" for name in ("graph_audit", "summary", "layers"))
    radio_dir = ROOT / "results/layers"
    cap_inputs = [radio_dir / k / "capacity.csv" for k in ROLES]
    radius_inputs = [radio_dir / k / "coverage.csv" for k in ROLES]
    curve = [coverage.read_csv(path) for path in radius_inputs]
    assert all(tuple(x["class"] for x in rows) == CLASSES for rows in curve)
    radii = np.array([[float(x["R_m"]) for x in rows] for rows in curve])
    sector_cap = array([coverage.read_csv(path)[0] for path in cap_inputs], ("sectorDL_Mbps", "sectorUL_Mbps"))
    sites0, sites5 = map(coverage.read_csv, site_inputs)
    cells0, cells5 = map(coverage.read_csv, cell_inputs)
    city = json.loads(CITY.read_bytes())
    assert city["sites"] == [sites0, sites5]
    assert [f["properties"]["demand"] for f in city["grid"]] == list(map(list, zip(cells0, cells5)))
    flags0, flags5 = (array(sites, ROLES).astype(bool) for sites in (sites0, sites5))
    demands0, demands5 = (array(cells, ("offered_DL_Mbps", "offered_UL_Mbps")) for cells in (cells0, cells5))
    site_pos0, site_pos5 = (array(sites, ("lat", "lon")) for sites in (sites0, sites5))
    grid = coverage.read_csv(grid_csv)
    cell_pos = array(grid, ("lat", "lon"))
    area, far = array(grid, ("area_km2", "far")).T
    weights = area*far
    cell_shape, cls, _, municipality, boundary, _ = coverage.source_geometry()
    for cells in cells0, cells5:
        np.testing.assert_array_equal(array(cells, ("grid_row", "class")),
                                      np.column_stack((np.arange(1, len(grid)+1), cls+1)))
        np.testing.assert_allclose(array(cells, ("lat", "lon")), cell_pos, rtol=0, atol=1e-12)
    assert np.array_equal(cls+1, array(grid, ("cls",)).ravel())
    assert [s["site_id"] for s in sites0] == [str(i) for i in range(1, BASE+1)]
    assert [s["site_id"] for s in sites5] == [str(i) for i in range(1, FORECAST+1)]
    assert np.array_equal(site_pos0, site_pos5[:BASE])
    assert np.array_equal(array(sites0, ("grid_row", "class")), array(sites5[:BASE], ("grid_row", "class")))
    assert flags5[:, 0].all() and flags0[:, 0].all()
    changed = flags0 != flags5[:BASE]
    assert changed.sum(axis=0).tolist() == [0, 0, 13] and np.all(flags5[:BASE] >= flags0)
    upgrade_ids = (np.flatnonzero(changed[:, 2])+1).tolist()
    additions = sites5[BASE:]
    assigned, site_cls = array(sites5, ("grid_row", "class")).astype(int).T
    assert np.array_equal(site_cls, cls[assigned-1]+1)
    new_cells = assigned[BASE:]-1
    added_class_counts = np.bincount(site_cls[BASE:], minlength=5)[1:].tolist()
    assert added_class_counts == [5, 12, 21, 0]
    assert len(set(new_cells)) == len(additions) == 38 and (demands0[new_cells] > 0).all()
    np.testing.assert_allclose(demands0, weights[:, None] / weights.sum() * demands0.sum(axis=0),
                               rtol=0, atol=1e-9)
    np.testing.assert_allclose(demands5, 2*demands0, rtol=0, atol=1e-9)
    np.testing.assert_allclose(demands0[:, 1], demands0[:, 0]/9, rtol=0, atol=1e-9)

    def evaluate(pos, flags, demand):
        return scenario(pos, flags, cell_pos, cls, demand, radii, sector_cap, area, weights)

    archived = [evaluate(site_pos0, flags0, demands0), evaluate(site_pos5, flags5, demands5)]
    assert [s["accessEdges"] for s in archived] == [8530, 9116]
    original_summary = coverage.read_csv(summary_file)
    original_reach = coverage.read_csv(reach_file)
    for y, (archive, audit) in enumerate(zip(archived, coverage.read_csv(audit_file), strict=True)):
        assert archive["accessEdges"] == int(audit["access_edges"])
        assert archive["carrierNodes"] == int(audit["carrier_nodes"])
        for d, direction in enumerate(DIRECTIONS):
            s = archive[direction]
            row = original_summary[2*y+d]
            assert s["unservedCellCount"] == 0 and s["unservedMbps"] < PARITY_TOL
            assert archive["count"] == int(row["unique_sites"])
            assert archive["layerCounts"] == {k: int(row[f"{k}_sites"]) for k in ROLES}
            for key, column in (("offeredMbps", "offered_Mbps"), ("servedMbps", "served_Mbps"),
                                ("unservedMbps", "unserved_Mbps"), ("grossCapacityMbps", "gross_capacity_Mbps")):
                np.testing.assert_allclose(s[key], float(row[column]), rtol=0, atol=PARITY_TOL)
        for r, k in enumerate(ROLES):
            reach = original_reach[3*y+r]
            assert archive["reach"][k]["reachedCentroids"] == int(reach["reached_centroids"])
            assert abs(archive["reach"][k]["areaFractionCentroidProxy"]-float(reach["area_fraction_centroid_proxy"])) < 1e-12
            assert abs(archive["reach"][k]["populationFractionCentroidProxy"]
                       -float(reach["population_fraction_centroid_proxy"])) < 1e-12

    physical_plan = json.loads(COVER_PLAN.read_bytes())
    assert physical_plan["epsg"] == 32637 and physical_plan["originUTM"] == coverage.ORIGIN.tolist()
    assert physical_plan["sourceSha256"][str(coverage.BASE.relative_to(ROOT))] == coverage.digest(site_inputs[0])
    base = physical_plan["sites"][:BASE]
    assert [s["id"] for s in base] == [f"region-{i:04d}" for i in range(1, BASE+1)]
    assert not any(s["added"] for s in base) and all(s["azimuths"] == coverage.AZ for s in base)
    assert [[s[k] for k in ROLES] for s in base] == flags0.tolist()
    assert [s["h"] for s in base] == [coverage.H[k-1] for k in site_cls[:BASE]]
    land = coverage.municipal_dry_land(municipality, boundary)
    base_xy = array(base, ("e", "n"))
    base_shift = np.linalg.norm(base_xy - np.round(coordinates(sites0), UTM_DP), axis=1)
    assert int(np.count_nonzero(base_shift)) == physical_plan["siting"]["movedBase"]
    new_xy, moves = place_additions(land, base_xy, additions, cell_shape)
    assert {554, 561} <= {m["sourceSiteId"] for m in moves}
    xy = np.vstack((base_xy, new_xy))
    wgs = land.wgs(xy)
    np.testing.assert_array_equal(wgs[:BASE], array(base, ("lon", "lat")))
    measures = land.measures(xy, check_wgs=True)
    assert land.compliant(measures).all()
    shore = np.floor(np.minimum(*measures[:2])*10)/10
    np.testing.assert_array_equal(shore[:BASE], array(base, ("shoreM",)).ravel())
    spacing = minimum_spacing(xy, land)
    assert spacing >= SEPARATION_M
    water_margin = land.certify_nearest_water(xy)
    tree = sh.STRtree(cell_shape)

    def geographic_cell(pos):
        i, g = tree.query(sh.points(pos), predicate="within")
        # No point on a grid boundary or within more than one cell.
        assert np.array_equal(i, np.arange(FORECAST))
        return g+1

    land_cells = geographic_cell(xy)
    np.testing.assert_array_equal(land_cells, geographic_cell(land.roundtrip(xy)))
    own_cell = assigned == land_cells
    outputs = []
    for i, row in enumerate(sites5):
        eid = (base[i]["id"] if i < BASE else f"demand-{i+1:04d}")
        cell = int(row["grid_row"])
        outputs.append(dict(id=eid, sourceSiteId=i+1, cellId=cell, e=float(xy[i, 0]), n=float(xy[i, 1]),
                            lat=float(wgs[i, 1]), lon=float(wgs[i, 0]), h=coverage.H[site_cls[i]-1],
                            added=i >= BASE, azimuths=coverage.AZ, shoreM=float(shore[i]),
                            **{"class": int(site_cls[i])}, layersNow=layers(sites0[i]) if i < BASE else "",
                            layersForecast=layers(row), inAssignedCell=bool(own_cell[i]),
                            geographicCellId=int(land_cells[i]), geographicClass=int(cls[land_cells[i]-1]+1),
                            cellDlMbps=[float(demands0[cell-1, 0]), float(demands5[cell-1, 0])],
                            cellUlMbps=[float(demands0[cell-1, 1]), float(demands5[cell-1, 1])]))
    assert len({s["id"] for s in outputs}) == FORECAST
    scenarios = dict(base=evaluate(wgs[:BASE, ::-1], flags0, demands0),
                     forecast=evaluate(wgs[:, ::-1], flags5, demands5))
    fixed = evaluate(wgs[:BASE, ::-1], flags0, demands5)
    plan = dict(
        version=1, kind="demand", epsg=32637, originUTM=coverage.ORIGIN.astype(int).tolist(),
        sites=outputs, scenarios=scenarios, fixedNetworkYear5=fixed,
        addedByClass=dict(zip("1234", added_class_counts)), cUpgradeSourceSiteIds=upgrade_ids,
        siting=dict(minShoreM=SHORE_CUTOFF, minCenterlineM=AXIS_M, minSeparationM=SEPARATION_M,
                    minimumSpacingM=spacing, rawWaterHaloM=WATER_HALO_M,
                    rawWaterSearchMarginM=water_margin, baselineAuditUrl="../coverage/siting.json",
                    movedBase=int(np.count_nonzero(base_shift)), maxBaseDisplacementM=round(float(base_shift.max()), 3),
                    baseOutsideAssignedCellCount=int((~own_cell[:BASE]).sum()),
                    movedAdded=len(moves), moves=moves, additionsInAssignedCell=int(own_cell[BASE:].sum())),
        radio=dict(receiverClasses=list(CLASSES), sectorsPerInstallation=SECTORS, utilization=LOAD,
                   cells=len(grid), positiveDemandCells=int((weights > 0).sum()),
                   receiverRadiusM={k: radii[i].tolist() for i, k in enumerate(ROLES)},
                   sectorCapacityMbps={k: dict(zip(DIRECTIONS, sector_cap[i].tolist()))
                                       for i, k in enumerate(ROLES)}),
        provenance=dict(
            assignment="lab3_method.txt:2539–2555, 2626–2627",
            interpretation=("Historical constructive, nonoptimal centroid-service plan under doubled offered traffic; "
                            "not a proof of minimum, necessity of an individual site, or build/coverage feasibility. "
                            "The municipal cover-all experiments and their additions are not part of this demand plan."),
            baselineReuse=("Copy only region-0001 through region-0525 by canonical source ID; no demand is removed "
                           "by moving sites. The corrected coordinates are shared by both years."),
            cellAssignment=("cellId/class and cellDlMbps/cellUlMbps retain the source grid_row, morphology and "
                            "offered traffic of the design assignment, not the site’s current geographic cell "
                            "and not a measure of traffic served by that site. geographicCellId/geographicClass "
                            "are the grid polygon containing the corrected coordinates and its morphology. "
                            "Radio reach uses the receiver cell’s class and the corrected transmitter coordinates."),
            sitingRule=("Keep compliant locations first, then move unsafe year-5 additions by ascending source "
                        "ID to nearby dry land, preferring the original assigned cell. No new roles or additional sites."),
            flow=("Recomputed after siting using the model in lab3_plan_refine.m:135–165: fixed offered traffic, "
                  "6,371 km haversine distance, receiver-class two-way radius, 0.7×3 sector capacity per installation, "
                  "independent DL/UL max flow using SciPy HiGHS and checked against a residual-network cut."),
            fixedNetworkYear5=("Corrected 525 year-0 coordinates and year-0 layers, with the same doubled "
                               "year-5 centroid demand as the expanded plan."),
            cellResidualThresholdMbps=CELL_TOL, flowCutToleranceMbps=PARITY_TOL,
            residualNote=("Unserved cell counts and maximum individual deficits are for this optimal allocation; "
                          "other optimal allocations may distribute the same aggregate deficit differently."),
            originalReplay=dict(base=archived[0], forecast=archived[1])),
        sourceSha256={str(path.relative_to(ROOT)): coverage.digest(path) for path in [
            *site_inputs, *cell_inputs, *cap_inputs, *radius_inputs, audit_file, summary_file, reach_file, CITY,
            COVER_PLAN, coverage.HYDRO, coverage.WATER_PBF, coverage.REFERENCE, coverage.BOUNDARY,
            coverage.GRID, grid_csv, ROOT / "lab3_plan_refine.m", ROOT / "lab3_plan_reached.m", ROOT / "lab3_method.txt"]})
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "plan.json").write_text(json.dumps(plan, ensure_ascii=False, separators=(",", ":"), allow_nan=False)+"\n",
                                   encoding="utf-8")
    fixed_fields = ["id", "sourceSiteId", "cellId", "class", "geographicCellId", "geographicClass",
                    "e", "n", "lat", "lon", "h", "added",
                    "layersNow", "layersForecast", "shoreM", "inAssignedCell"]
    with (OUT / "sites.csv").open("w", newline="", encoding="utf-8") as file:
        writer = csv.writer(file, lineterminator="\n")
        writer.writerow([*fixed_fields, "cellDlNowMbps", "cellDlYear5Mbps", "cellUlNowMbps", "cellUlYear5Mbps"])
        for row in outputs:
            writer.writerow([*(row[k] for k in fixed_fields), *row["cellDlMbps"], *row["cellUlMbps"]])
    for name, result in (*scenarios.items(), ("fixedNetworkYear5", fixed)):
        print(name, result["count"], result["accessEdges"], *(result[d] for d in DIRECTIONS))
    print("Forecast moves:", moves)
    print("Minimum spacing:", spacing, "raw water margin:", water_margin, "in assigned cell:", own_cell[BASE:].sum())


if __name__ == "__main__":
    run()
