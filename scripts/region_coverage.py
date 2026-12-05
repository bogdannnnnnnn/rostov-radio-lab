#!/usr/bin/env python3
"""Rebuild the synthetic municipal B20 envelope and terrain sampling/repair audit.

Offline GIS/RF environment used: numpy 2.2.6, scipy 1.15.3, shapely 2.0.7,
pyproj 3.6.1 and osmium 4.3.2. The historic additions CSV is an immutable
archive of the old published layout, not a plan of valid transmitter sites.
"""
import csv
import hashlib
import json
from pathlib import Path
import sys

import numpy as np
import shapely as sh
from pyproj import Transformer
from scipy.ndimage import map_coordinates
from scipy.optimize import brentq
from scipy.spatial import cKDTree
from shapely.geometry import Point, mapping, shape
from shapely.ops import nearest_points, transform

from region_hydro import PBF, PBF_SHA
from region_siting import AXIS_M, SEPARATION_M, SHORE_CUTOFF, UTM_DP, WATER_HALO_M, WGS_DP, DryLand, minimum_spacing

ROOT = Path(__file__).resolve().parents[2]
WEB = ROOT / "rostov-radio-lab"
OUT = WEB / "public/data/region/coverage"
ORIGIN = np.array([548000., 5234000.])
TO_UTM = Transformer.from_crs(4326, 32637, always_xy=True)
TO_WGS = Transformer.from_crs(32637, 4326, always_xy=True)
AZ = [30, 150, 270]
F = [0.806, 0.847]
H = [25, 30, 35, 40]
PENALTY = 12 * (60 / 70) ** 2
STEP, DESIGN_STEP, PROFILE_STEP = 20, 45, 20
GRID = ROOT / "geo/rostov-na-donu_grid.geojson"
BOUNDARY = ROOT / "geo/boundary.geojson"
BASE = ROOT / "results/plan/refined_sites_year0.csv"
BUDGET = ROOT / "results/layers/A/coverage.csv"
PASSPORT = ROOT / "results/layers/A/passport.csv"
DEM = ROOT / "results/maps/terrain/N47E039.hgt"
REFERENCE = WEB / "public/data/radio/reference.geojson"
HYDRO = OUT.parent / "hydro.json"
WATER_PBF = ROOT / "geo" / PBF
LEGACY = OUT / "legacy-additions.csv"
LEGACY_SHA = "7f76f20e4110400959219c0d79da440a55745a9a29571e2650613643c60c84e2"
LEGACY_PLAN_SHA = "26354a6c962b1af16e4562aae031d1aff430287953bceab833ef5fa06292f4a7"
LEGACY_COMMIT = "b4c7ba561b5cfd8c6f861c69457c27ed91447ebc"
ARCHIVE = ROOT / "results/plan/archive_20261120_004941_797/refined_sites_year0.csv"
BASE_SHA = "991aa435c51a50500772901b0c45d817ff72feb704a6e2d7691f453f9ab37d50"


def read_csv(path):
    with path.open(newline="") as src:
        return list(csv.DictReader(src))


def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as src:
        for chunk in iter(lambda: src.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def local(geom):
    def project(x, y):
        x, y = TO_UTM.transform(x, y)
        return np.asarray(x) - ORIGIN[0], np.asarray(y) - ORIGIN[1]
    return transform(project, geom)


def geographic(geom):
    return transform(lambda x, y: TO_WGS.transform(
        np.asarray(x) + ORIGIN[0], np.asarray(y) + ORIGIN[1]), geom)


def loss(d, f, height, cls):
    """Same TR 38.901 NLOS formulas as the frozen layer calculator."""
    d = np.maximum(10, d)
    m = np.hypot(d, height - 1.5)
    if cls < 2:
        bp = 4 * (height - 1) * .5 * f * 1e9 / 3e8
        los = np.where(d > bp, 28 + 40*np.log10(m) + 20*np.log10(f)
                       - 9*np.log10(bp**2 + (height-1.5)**2),
                       28 + 22*np.log10(m) + 20*np.log10(f))
        return np.maximum(los, 13.54 + 39.08*np.log10(m) + 20*np.log10(f))
    b = 10 if cls == 2 else 5
    bp = 2*np.pi*height*1.5*f*1e9/3e8

    def first(x):
        return (20*np.log10(40*np.pi*x*f/3) + min(.03*b**1.72, 10)*np.log10(x)
                - min(.044*b**1.72, 14.77) + .002*np.log10(b)*x)

    los = np.where(d > bp, first(bp) + 40*np.log10(m/bp), first(m))
    nlos = (161.04 - 7.1*np.log10(20) + 7.5*np.log10(b)
            - (24.37-3.7*(b/height)**2)*np.log10(height)
            + (43.42-3.1*np.log10(height))*(np.log10(m)-3) + 20*np.log10(f)
            - (3.2*np.log10(11.75*1.5)**2-4.97))
    return np.maximum(los, nlos)


def grid(bounds, step, offset=0):
    west, south, east, north = bounds
    west, south = np.floor(np.array([west, south])/step)*step
    xx = np.arange(west+step/2+offset, east+step, step)
    yy = np.arange(south+step/2+offset, north+step, step)
    x, y = np.meshgrid(xx, yy)
    return np.c_[x.ravel(), y.ravel()], (west, south, len(xx), len(yy))


def assign(xy, municipality, cells, cls):
    keep = sh.intersects_xy(municipality, xy[:, 0], xy[:, 1])
    out = np.full(len(xy), -1, np.int8)
    query = sh.STRtree(cells).query(sh.points(xy[keep]), predicate="intersects")
    # If exactly on a class boundary, use lowest class index deterministically.
    assigned = np.full(keep.sum(), 4, np.int8)
    np.minimum.at(assigned, query[0], cls[query[1]])
    assert not np.any(assigned == 4), "Municipal sample has no canonical morphology"
    out[keep] = assigned
    return out


def serialize_sites(sites, land):
    output = []
    coords = np.array([s[0] for s in sites])
    assert np.array_equal(coords, np.round(coords, UTM_DP))
    m = land.measures(coords, check_wgs=True)
    assert np.all(land.compliant(m)) and minimum_spacing(coords, land) >= SEPARATION_M
    clearances = np.floor(np.minimum(m[0],m[1])*10)/10
    for i, ((xy, h, flags, added), (lon, lat), clearance) in enumerate(
            zip(sites, land.wgs(coords), clearances), 1):
        output.append(dict(id=f"region-{i:04d}", e=float(xy[0]), n=float(xy[1]),
                           h=h, lat=float(lat), lon=float(lon), A=flags[0], B=flags[1],
                           C=flags[2], added=added, azimuths=AZ, shoreM=float(clearance)))
    return output


def radius_table(mapl):
    return np.array([[[brentq(lambda d: loss(d, f, h, c)-mapl[c, j]+PENALTY,
                              10, 5000) for j, f in enumerate(F)]
                      for c in range(4)] for h in H])


def analytic(masks, sites, rad):
    coords = np.array([s[0] for s in sites])
    hi = np.array([H.index(s[1]) for s in sites])
    output = []
    for j in range(3):
        result = []
        for k, mask in enumerate(masks):
            radii = rad[hi, k, j] if j < 2 else np.min(rad[hi, k], axis=1)
            # Inscribed GEOS disk polygons; 192 segments/circle. A hole
            # is never hidden by a circumscribed or snapped-off approximation.
            cover = sh.union_all(sh.buffer(sh.points(coords), radii, quad_segs=48))
            result.append(mask.difference(cover))
        output.append(result)
    return output


def terrain_audit(xy, classes, sites, rad, mapl, dem, by_site=False):
    """Test every disk-eligible link; return per-direction and same-site bits."""
    coords = np.array([s[0] for s in sites])
    heights = np.array([s[1] for s in sites])
    hix = np.array([H.index(h) for h in heights])
    tree = cKDTree(coords)
    z1 = elevations(xy, dem)
    z0 = elevations(coords, dem)
    assert np.all(np.isfinite(z1)) and np.all(np.isfinite(z0))
    assert not by_site or len(xy) == 1
    size = len(sites) if by_site else len(xy)
    result = np.zeros(size, np.uint8)
    best = np.full((size, 3), -np.inf)
    rmax = rad.max()
    for start in range(0, len(xy), 2500):
        end = min(start+2500, len(xy))
        links = tree.query_ball_point(xy[start:end], rmax, return_sorted=True)
        src = np.concatenate(links).astype(int)
        dst = np.repeat(np.arange(start, end), [len(v) for v in links])
        delta = xy[dst] - coords[src]
        d = np.linalg.norm(delta, axis=1)
        radius = rad[hix[src], classes[dst]]
        keep = d <= np.max(radius, axis=1)
        src, dst, delta, d, radius = (v[keep] for v in (src,dst,delta,d,radius))
        if not len(src):
            continue
        steps = np.maximum(2, np.ceil(d/PROFILE_STEP).astype(int))
        t = np.arange(1, steps.max())[None, :] / steps[:, None]
        valid = t < 1
        t = np.where(valid, t, .5)
        positions = coords[src, None, :] + t[:, :, None]*delta[:, None, :]
        zs = elevations(positions, dem)
        assert np.all(np.isfinite(zs)), "DEM void/outside profile"
        hs, hr = z0[src]+heights[src], z1[dst]+1.5
        intrusion = zs - (hs[:, None]+t*(hr-hs)[:, None])
        dd = np.maximum(1, d)[:, None]
        dist3d = np.hypot(np.maximum(10, d), hs-hr)
        margins = []
        for j, f in enumerate(F):
            v = np.max(np.where(valid, intrusion*np.sqrt(
                2/((.299792458/f)*dd*t*(1-t))), -np.inf), axis=1)
            ke = np.where(v > -.78, 6.9+20*np.log10(
                np.hypot(v-.1, 1)+v-.1), 0)
            fs = 32.45+20*np.log10(f)+20*np.log10(dist3d)
            model = np.zeros(len(d))
            for h in H:
                for c in range(4):
                    ix = (heights[src]==h)&(classes[dst]==c)
                    model[ix] = loss(d[ix], f, h, c)
            margin = mapl[classes[dst],j] - PENALTY - np.maximum(model, fs+ke)
            margins.append(np.where(d<=radius[:,j],margin,-np.inf))
        margins.append(np.minimum(*margins))
        idx = src if by_site else dst
        for j, m in enumerate(margins):
            np.maximum.at(best[:, j], idx, m)
            np.bitwise_or.at(result, idx[m >= 0], np.uint8(1 << j))
    return result, best


def elevations(xy, dem):
    shape_ = xy.shape[:-1]
    pts = xy.reshape(-1, 2)+ORIGIN
    lon, lat = TO_WGS.transform(pts[:, 0], pts[:, 1])
    rows = (48-np.asarray(lat))*3600
    cols = (np.asarray(lon)-39)*3600
    el = map_coordinates(dem, [rows, cols], order=1, mode="constant", cval=np.nan)
    return el.reshape(shape_)


def source_geometry():
    props = json.loads(GRID.read_text())["features"]
    cells = np.array([local(shape(f["geometry"])) for f in props])
    cls = np.array([int(f["properties"]["cls"])-1 for f in props])
    assert len(cells)==1593 and np.all(sh.is_valid(cells))
    masks = [sh.union_all(cells[cls==k]) for k in range(4)]
    municipality = sh.union_all(masks)
    osm_boundary = sh.union_all([local(shape(f["geometry"]))
                                for f in json.loads(BOUNDARY.read_text())["features"]])
    reprojection_gap = municipality.symmetric_difference(osm_boundary).area
    assert reprojection_gap < 1000, reprojection_gap
    return cells, cls, masks, municipality, osm_boundary, reprojection_gap


def municipal_dry_land(municipality, osm_boundary):
    """Load the common physical siting domain without reading any site's plan."""
    assert digest(WATER_PBF) == PBF_SHA
    axes = sh.union_all([local(shape(f["geometry"])) for f in json.loads(REFERENCE.read_text())["features"]
                         if f["properties"].get("kind")=="river"])
    return DryLand(HYDRO, WATER_PBF, municipality, osm_boundary, axes, ORIGIN, TO_UTM, TO_WGS, local)


def load_dem(path=DEM):
    """Read the RF terrain tile with the calculator's SRTM void convention."""
    raw = np.fromfile(path, dtype=">i2").reshape(3601,3601).astype(np.float32)
    raw[raw == -32768] = np.nan
    return raw


def original_plan(municipality, osm_boundary):
    assert digest(BASE) == digest(ARCHIVE) == BASE_SHA
    assert digest(LEGACY) == LEGACY_SHA
    records = read_csv(BASE)
    assert len(records)==525
    base = []
    for r in records:
        xy = np.array(TO_UTM.transform(float(r["lon"]), float(r["lat"])))-ORIGIN
        base.append((xy,H[int(r["class"])-1],tuple(r[k]=="1" for k in "ABC"),False))
    assert all(s[2][0] and municipality.covers(Point(s[0])) for s in base)
    assert [sum(s[2][j] for s in base) for j in range(3)]==[525,486,117]
    added = []
    for i, r in enumerate(read_csv(LEGACY), 526):
        assert r["id"] == f"region-{i:04d}" and int(r["h"]) in H
        added.append((np.array([float(r["e"]),float(r["n"])]),int(r["h"]),(True,False,False),True))
    assert len(added) == 644
    land = municipal_dry_land(municipality, osm_boundary)
    original = base+added
    coords = np.array([s[0] for s in original])
    before = dict(base=land.summarize(coords[:len(base)]), added=land.summarize(coords[len(base):]))
    return original, len(base), land, before


def run(siting_only=False):
    cells, cls, masks, municipality, osm_boundary, reprojection_gap = source_geometry()
    original, base_count, land, before = original_plan(municipality, osm_boundary)
    print("Siting before", json.dumps(before), flush=True)
    sites, moved = land.relocate(original, base_count)
    base = sites[:base_count]
    legacy_count = len(sites)
    if siting_only:
        final = serialize_sites(sites, land)
        print("Siting relocation check", json.dumps(dict(moved=len(moved), base=sum(
              r["cohort"]=="base" for r in moved), maxDisplacementM=max(
              (r["displacementM"] for r in moved), default=0), minimumShoreM=min(
              r["shoreM"] for r in final))), flush=True)
        return
    mapl = np.array([[float(r["MAPL_"+j+"_dB"]) for j in ("DL","UL")] for r in read_csv(BUDGET)])
    rad = radius_table(mapl)
    same = rad.min(axis=2)
    additions = []

    def positioned(x, h):
        return (np.round(x, UTM_DP), h, (True,False,False), True)

    def insert(site, reason):
        sites.append(site)
        additions.append(reason)

    # Analytic candidate score uses only the compatible catchment morphology,
    # candidate-specific height and angularly conservative same-site radius.
    base_holes = analytic(masks, base, rad)
    remaining = analytic(masks, sites, rad)[2]
    design, _ = grid(municipality.bounds, DESIGN_STEP, offset=5)
    dclass = assign(design, municipality, cells, cls)
    region = dclass>=0
    holes = region & np.logical_or.reduce([
        (dclass==k)&sh.intersects_xy(remaining[k], design[:,0], design[:,1])
        for k in range(4)])
    targets, tc = design[holes], dclass[holes]
    candidates = design[region&land.can_add(design)]
    cc = assign(candidates,municipality,cells,cls)
    occupied = cKDTree([s[0] for s in sites]).query(candidates)[0] >= SEPARATION_M + .01
    tree = cKDTree(targets)
    neighbors = tree.query_ball_point(candidates, rad.min(axis=2).max(), return_sorted=True)
    ids = np.concatenate(neighbors).astype(int)
    ci = np.repeat(np.arange(len(candidates)), [len(x) for x in neighbors])
    accept = occupied[ci] & (np.linalg.norm(candidates[ci]-targets[ids],axis=1) <= same[cc[ci],tc[ids]]-15)
    from scipy.sparse import csr_matrix
    cover = csr_matrix((np.ones(accept.sum(),dtype=np.int32),(ci[accept],ids[accept])),
                       shape=(len(candidates),len(targets)))
    reverse = cover.T.tocsr()
    scores = np.asarray(cover.sum(axis=1)).ravel()
    visited = np.zeros(len(targets),bool)
    for _ in range(1100):
        i = int(np.argmax(scores))
        if scores[i]<=0:
            break
        insert(positioned(candidates[i],H[cc[i]]), "analytic-design-grid")
        covered = cover.indices[cover.indptr[i]:cover.indptr[i+1]]
        for k in covered[~visited[covered]]:
            idx = reverse.indices[reverse.indptr[k]:reverse.indptr[k+1]]
            scores[idx] -= 1
        visited[covered] = True
    print("After greedy",len(sites),"unhandled design samples",int((~visited).sum()),flush=True)
    del neighbors, ids, ci, accept, cover, reverse, scores, visited

    choices = cKDTree(candidates)

    def options(target, k, occupied, anchor=None):
        radius = float(same[:,k].max())
        nearby = choices.query_ball_point(target, radius, return_sorted=True)
        tests = [target, *candidates[nearby]]
        if anchor is not None:
            tests.append(anchor)
        nearest = land.nearest(target, occupied, limit=radius)
        if nearest is not None:
            tests.append(nearest)
        tests = np.unique(np.round(tests, UTM_DP), axis=0)
        distances = np.linalg.norm(tests-target, axis=1)
        keep = (distances <= radius) & land.can_add(tests)
        keep &= cKDTree(occupied).query(tests)[0] >= SEPARATION_M + .003
        tests, distances = tests[keep], distances[keep]
        if not len(tests):
            return []
        test_cls = assign(tests, municipality, cells, cls)
        out = []
        for i in np.lexsort((tests[:,1],tests[:,0],distances)):
            preferred = test_cls[i]
            for h in sorted(range(len(H)), key=lambda h: (h != preferred, -same[h,k], H[h])):
                if distances[i] <= same[h,k]:
                    out.append(positioned(tests[i],H[h]))
        return out

    # Repair continuous holes, including narrow boundary fragments between samples.
    # Do not place a transmitter inside a water hole to reach its receivers.
    for _ in range(5):
        holes = analytic(masks, sites, rad)[2]
        changed = 0
        for k, g in enumerate(holes):
            parts = list(sh.get_parts(g))
            for p in sorted(parts,key=lambda p:(-p.area,*p.bounds)):
                if p.area<=1e-6:
                    continue
                core = p.intersection(land.search)
                target = np.array(p.representative_point().coords[0])
                anchor = np.array(core.representative_point().coords[0]) if core.area else None
                # If the representative is unreachable, use a reachable point
                # on the portion of the hole nearest to permissible land.
                if land.search.distance(Point(target)) >= same[:,k].max()-2:
                    target = np.array(nearest_points(p, land.search)[0].coords[0])
                eligible = options(target, k, [s[0] for s in sites], anchor)
                if eligible:
                    insert(eligible[0], "continuous-repair")
                    changed += 1
        if changed==0:
            break
    print("After continuous repair",len(sites),flush=True)

    sample, (west,south,cols,rows) = grid(municipality.bounds, STEP)
    klass = assign(sample,municipality,cells,cls)
    inside = klass>=0
    xy, ct = sample[inside], klass[inside]
    # Independent registration of representative points of all clipped cells.
    # This includes slivers with no 20 m raster center.
    reps = sh.get_coordinates(sh.point_on_surface(cells))
    audits = np.r_[xy,reps]
    ac = np.r_[ct,cls]
    raw = load_dem()
    bits0, margin0 = terrain_audit(audits,ac,base,rad,mapl,raw)
    bits, margins = bits0.copy(), margin0.copy()
    if len(sites)>len(base):
        extra, extra_margin = terrain_audit(audits,ac,sites[len(base):],rad,mapl,raw)
        bits |= extra
        np.maximum(margins, extra_margin, out=margins)
    for cycle in range(4):
        misses = np.flatnonzero((bits&4)==0)
        print("Terrain iteration",cycle,"sites",len(sites),"holes",len(misses),flush=True)
        if not len(misses):
            break
        fixes = []
        optimistic_distance = sh.distance(sh.points(audits[misses]), land.potential)
        reachable = optimistic_distance <= same[:,ac[misses]].max(axis=0)+.02
        pending = set(misses[reachable])
        for i in misses[reachable]:
            if i not in pending:
                continue
            a, k = audits[i], ac[i]
            eligible = options(a, k, [s[0] for s in sites+fixes])
            if not eligible:
                continue
            passed, _ = terrain_audit(a.reshape(1,2), np.array([k]), eligible, rad, mapl, raw, by_site=True)
            yes = np.flatnonzero(passed&4)
            if len(yes):
                new = eligible[yes[0]]
                fixes.append(new)
                pending_indices = np.array(sorted(pending))
                d = np.linalg.norm(audits[pending_indices]-new[0], axis=1)
                nearby = pending_indices[d <= same[H.index(new[1]), ac[pending_indices]]]
                b, _ = terrain_audit(audits[nearby], ac[nearby], [new], rad, mapl, raw)
                pending.difference_update(nearby[(b&4)!=0])
            if len(fixes)==120:
                break
        if not fixes:
            break
        for site in fixes:
            insert(site, "terrain-repair")
        extra,extra_margin=terrain_audit(audits,ac,fixes,rad,mapl,raw)
        bits |= extra
        np.maximum(margins, extra_margin, out=margins)
    complete_holes = analytic(masks, sites, rad)
    assert np.all((bits & bits0)==bits0)
    assert np.all(((bits & 4)==0)|((bits & 3)==3))
    serialized=serialize_sites(sites, land)
    remaining = np.flatnonzero((bits&4)==0)
    distances = sh.distance(sh.points(audits[remaining]), land.potential)
    outside_reach = distances > same[:,ac[remaining]].max(axis=0)+.02
    unresolved = dict(raster=int((remaining<len(xy)).sum()),
                      cellRepresentatives=int((remaining>=len(xy)).sum()),
                      beyondOptimisticDryLandRadius=int(outside_reach.sum()),
                      beyondOptimisticDryLandRadiusRaster=int((outside_reach&(remaining<len(xy))).sum()),
                      beyondOptimisticDryLandRadiusCellRepresentatives=int((outside_reach&(remaining>=len(xy))).sum()))
    coords = np.array([s[0] for s in sites])
    after = dict(base=land.summarize(coords[:base_count]), added=land.summarize(coords[base_count:]))
    certificate = dict(checkedSites=len(coords), checkedRepresentations=2*len(coords),
                       minimumDistanceSlackM=land.certify_nearest_water(coords))
    siting_contract = dict(auditUrl="siting.json", minShoreM=SHORE_CUTOFF, minCenterlineM=AXIS_M,
                           minSeparationM=SEPARATION_M, localDecimals=UTM_DP, wgs84Decimals=WGS_DP,
                           movedBase=sum(r["cohort"]=="base" for r in moved),
                           movedAdded=sum(r["cohort"]=="legacy-added" for r in moved),
                           newAdditions=len(additions))
    audit = dict(version=1, epsg=32637, originUTM=ORIGIN.astype(int).tolist(), **siting_contract,
                 method=dict(relocation="retain all compliant historic sites; nearest admissible land within 2000 m in stable historic ID order",
                             clearanceOrder=["exact OSM", "published hydro", "legacy axes"],
                             shoreMetric="minimum distance to both water polygon sets, including boundaries, after local and WGS84 serialization",
                             exactOsmClippingPadM=WATER_HALO_M, unfilteredWaterOsmAreas=land.source_area_count,
                             localWaterRelationCandidates=land.relation_count,
                             receiverPolicy="municipal receiver geometry unchanged; water receivers remain included",
                             remainingDistanceTest="distance to optimistic admissible land exceeds the largest available same-site RF radius for receiver class"),
                 provenance=dict(pbfSha256=PBF_SHA, publishedHydroSha256=digest(HYDRO),
                                 historicalAdditionsArchive=LEGACY.name, historicalAdditionsArchiveSha256=LEGACY_SHA,
                                 historicalPlanSha256=LEGACY_PLAN_SHA, historicalPlanGitCommit=LEGACY_COMMIT,
                                 canonicalBaseArchive=str(ARCHIVE.relative_to(ROOT)), canonicalBaseSha256=BASE_SHA),
                 before=before, after=after, minimumSpacingM=minimum_spacing(coords, land),
                 nearestWaterCertificate=certificate,
                 unresolvedTwoWay=unresolved, moved=moved,
                 added=[dict(id=p["id"], e=p["e"], n=p["n"], lat=p["lat"], lon=p["lon"],
                             shoreM=p["shoreM"], reason=reason)
                        for p,reason in zip(serialized[legacy_count:],additions)])
    raster = np.full(len(sample),255,np.uint8)
    raster[inside] = bits0[:len(xy)] | (bits[:len(xy)]<<3)
    (OUT/"grid.bin").write_bytes(raster.tobytes())

    def scenario(ss, geometric, b, m):
        data = dict(count=len(ss),addedCount=sum(s[3] for s in ss),
                    layerCounts={key:sum(s[2][j] for s in ss) for j,key in enumerate("ABC")})
        for j,key in enumerate(("DL","UL","twoWay")):
            missing = sum(g.area for g in geometric[j])
            reached = (b & (1<<j))!=0
            data[key] = dict(analyticCoveredKm2=(municipality.area-missing)/1e6,
                             analyticUncoveredM2=missing,
                             rasterCovered=int(reached[:len(xy)].sum()),
                             rasterUncovered=int((~reached[:len(xy)]).sum()),
                             cellRepresentativeUncovered=int((~reached[len(xy):]).sum()),
                             minimumPassingMarginDb=float(m[reached,j].min()) if reached.any() else None)
        return data

    base_data=scenario(base,base_holes,bits0,margin0)
    complete=scenario(sites,complete_holes,bits,margins)
    print("Continuous/raster evidence",json.dumps([base_data,complete]),flush=True)
    features=[]
    for name,g in (("base",base_holes),("complete",complete_holes)):
        for j,key in enumerate(("DL","UL","twoWay")):
            for k,poly in enumerate(g[j],1):
                if poly.is_empty:
                    continue
                features.append(dict(type="Feature",geometry=mapping(geographic(poly)),
                                     properties=dict(scenario=name,direction=key,classId=k,uncoveredM2=poly.area)))
    (OUT/"uncovered.geojson").write_text(json.dumps(dict(type="FeatureCollection",features=features),
                                                   separators=(",",":")))
    with (OUT/"sites.csv").open("w",newline="") as f:
        w=csv.DictWriter(f,fieldnames=serialized[0].keys()); w.writeheader(); w.writerows(serialized)
    (OUT/"sites.geojson").write_text(json.dumps(dict(type="FeatureCollection",features=[
        dict(type="Feature",geometry=dict(type="Point",coordinates=[p["lon"],p["lat"]]),properties=p)
        for p in serialized]),separators=(",",":")))
    with (OUT/"margins.csv").open("w",newline="") as f:
        w=csv.writer(f); w.writerow(["kind","e","n","class","base_bits","complete_bits",
                                     "base_dl_db","base_ul_db","base_same_site_db",
                                     "complete_dl_db","complete_ul_db","complete_same_site_db"])
        # Per-cell/sliver independent evidence and all failed audit raster points.
        for i in np.r_[np.arange(len(xy),len(audits)),np.flatnonzero((bits[:len(xy)]&4)==0)]:
            w.writerow(["cell-representative" if i>=len(xy) else "uncovered-raster",*audits[i],
                        ac[i]+1,bits0[i],bits[i],*margin0[i],*margins[i]])
    sources=[GRID,BOUNDARY,BASE,ARCHIVE,BUDGET,PASSPORT,DEM,REFERENCE,HYDRO,LEGACY,WATER_PBF]
    plan=dict(version=1, originUTM=ORIGIN.astype(int).tolist(), epsg=32637, sites=serialized,
              siting=siting_contract,
              scenarios=dict(base=base_data,complete=complete),
              grid=dict(url="grid.bin",cols=cols,rows=rows,west=west,south=south,step=STEP,
                        encoding="row-south-to-north-u8",registration="lower-left-edge; pixel center +step/2",
                        legend=dict(baseDL=1,baseUL=2,baseTwoWay=4,completeDL=8,completeUL=16,
                                    completeTwoWay=32,outside=255)),
              evidence=dict(areaKm2=municipality.area/1e6,osmBoundaryProjectionDifferenceM2=reprojection_gap,
                            rasterMunicipalSamples=len(xy),cellRepresentativeSamples=len(reps),
                             analyticZonesUrl="uncovered.geojson",sampleMarginsUrl="margins.csv",
                             allDeclaredSamplesTwoWay=bool(np.all(bits&4)),
                             unresolvedTwoWay=unresolved,
                            exactAnalyticUncoveredM2=complete["twoWay"]["analyticUncoveredM2"]),
              parameters=dict(band="LTE B20",frequenciesGHz=F,ratesMbps=[2,.256],uePC=3,
                              uePowerDbm=23,ueHeightM=1.5,bsPowerDbm=46,
                              boresightGainDbi=8+10*np.log10(16/2),siteHeightsAglM=H,
                              horizontalBeamwidthDeg=70,worstSectorOffsetDeg=60,
                              sectorEnvelopePenaltyDb=PENALTY,verticalPattern="not modeled",
                              maplDb=mapl.tolist(),radiusMByHeightAndReceiverClass=rad.tolist(),
                              dem="SRTM N47E039 HGT 1 arc-second, bilinear; max(NLOS, FSPL + worst sampled knife edge)",
                              terrainProfileStepMaxM=PROFILE_STEP,designGridStepM=DESIGN_STEP,
                               sitingWater="66 m from full OSM and published water polygons; outside old 60 m major river axis buffer"),
               sourceSha256={str(s.relative_to(ROOT)):digest(s) for s in sources})
    (OUT/"siting.json").write_text(json.dumps(audit,separators=(",",":"),allow_nan=False)+"\n")
    (OUT/"plan.json").write_text(json.dumps(plan,separators=(",",":"),allow_nan=False))
    assert len(raster)==cols*rows
    print(f"REGION VALIDATION PASS: {len(base)} base + {len(sites)-len(base)} additions")


def verify():
    plan = json.loads((OUT/"plan.json").read_text())
    g = plan["grid"]
    a = np.fromfile(OUT/g["url"], dtype=np.uint8)
    assert len(a)==g["cols"]*g["rows"]
    inside = a!=255
    assert inside.sum()==plan["evidence"]["rasterMunicipalSamples"]
    assert np.all(a[inside] < 64)
    for mode, shift in (("base",0),("complete",3)):
        for j,k in enumerate(("DL","UL","twoWay")):
            p=plan["scenarios"][mode][k]
            assert np.count_nonzero(a[inside] & (1<<(shift+j)))==p["rasterCovered"]
            assert p["rasterCovered"]+p["rasterUncovered"]==inside.sum()
        assert np.all(((a[inside] & (4<<shift))==0)|((a[inside] & (3<<shift))==(3<<shift)))
    assert np.all(((a[inside] & 7) & ~(a[inside] >> 3)) == 0)
    sites=plan["sites"]
    assert len(sites)==len({(p["e"],p["n"]) for p in sites})
    assert len(sites)==plan["scenarios"]["complete"]["count"]
    assert len([p for p in sites if not p["added"]])==525
    assert all(p["A"] and not p["B"] and not p["C"] for p in sites if p["added"])
    for path, sha in plan["sourceSha256"].items():
        assert digest(ROOT/path)==sha
    cells, cls, _, bound, boundary, _ = source_geometry()
    original, base_count, land, before = original_plan(bound,boundary)
    history, moved = land.relocate(original,base_count)
    audit = json.loads((OUT/plan["siting"]["auditUrl"]).read_bytes())
    assert audit["before"] == before and audit["moved"] == moved
    assert audit["newAdditions"] == len(sites)-len(original) == len(audit["added"])
    assert audit["minShoreM"] == SHORE_CUTOFF and audit["minCenterlineM"] == AXIS_M
    coords = np.array([(p["e"],p["n"]) for p in sites])
    reconstructed = [(xy,p["h"],tuple(p[k] for k in "ABC"),p["added"]) for xy,p in zip(coords,sites)]
    assert serialize_sites(reconstructed, land) == sites
    assert serialize_sites(history, land) == sites[:len(history)]
    assert abs(bound.area/1e6-plan["evidence"]["areaKm2"])<1e-8
    assert audit["after"] == dict(base=land.summarize(coords[:base_count]), added=land.summarize(coords[base_count:]))
    assert audit["minimumSpacingM"] == minimum_spacing(coords, land) >= SEPARATION_M
    assert audit["method"]["exactOsmClippingPadM"] == WATER_HALO_M
    assert audit["nearestWaterCertificate"] == dict(
        checkedSites=len(coords), checkedRepresentations=2*len(coords),
        minimumDistanceSlackM=land.certify_nearest_water(coords))
    csv_sites = read_csv(OUT/"sites.csv")
    geo_sites = json.loads((OUT/"sites.geojson").read_bytes())["features"]
    assert len(csv_sites)==len(geo_sites)==len(sites)
    for p,c,f in zip(sites,csv_sites,geo_sites):
        assert c["id"]==p["id"] and all(float(c[k])==p[k] for k in ("e","n","lat","lon","h","shoreM"))
        assert f["properties"]==p and f["geometry"]["coordinates"]==[p["lon"],p["lat"]]
    zones = json.loads((OUT/"uncovered.geojson").read_text())["features"]
    for mode in ("base","complete"):
        for key in ("DL","UL","twoWay"):
            area = sum(f["properties"]["uncoveredM2"] for f in zones
                       if f["properties"]["scenario"]==mode and f["properties"]["direction"]==key)
            assert abs(area-plan["scenarios"][mode][key]["analyticUncoveredM2"])<1e-5
    samples=read_csv(OUT/"margins.csv")
    audit=[p for p in samples if p["kind"]=="cell-representative"]
    assert len(audit)==1593
    representatives=sh.get_coordinates(sh.point_on_surface(cells))
    assert np.array_equal(representatives, np.array([(float(p["e"]),float(p["n"])) for p in audit]))
    receivers, (west,south,cols,rows) = grid(bound.bounds, STEP)
    assert (west,south,cols,rows) == tuple(g[k] for k in ("west","south","cols","rows"))
    assert np.array_equal(inside, assign(receivers,bound,cells,cls)>=0)
    sh.prepare(land.exact)
    wet=sh.contains_xy(land.exact, receivers[:,0], receivers[:,1]) & inside
    assert wet.any()
    wet_reached=int(np.count_nonzero(wet & ((a&32)!=0)))
    assert plan["evidence"]["allDeclaredSamplesTwoWay"] == (
        not plan["scenarios"]["complete"]["twoWay"]["rasterUncovered"] and
        not plan["scenarios"]["complete"]["twoWay"]["cellRepresentativeUncovered"])
    residual=[p for p in samples if p["kind"]=="uncovered-raster"]
    miss=inside & ((a&32)==0)
    assert np.array_equal(receivers[miss], np.array(
        [(float(p["e"]),float(p["n"])) for p in residual]).reshape(-1,2))
    assert len(residual) == plan["evidence"]["unresolvedTwoWay"]["raster"]
    assert sum((int(p["complete_bits"])&4)==0 for p in audit) == plan["evidence"]["unresolvedTwoWay"]["cellRepresentatives"]
    for p in samples:
        for key in ("base","complete"):
            for j,k in enumerate(("dl","ul","same_site")):
                assert (float(p[f"{key}_{k}_db"])>=0)==bool(int(p[f"{key}_bits"])&(1<<j))
    print("REGION ARTIFACT CHECK PASS",len(sites),int(inside.sum()),len(audit),
          "wet raster receivers two-way",wet_reached,"/",int(wet.sum()))


if __name__=="__main__":
    if sys.argv[1:]==["--verify"]:
        verify()
    elif sys.argv[1:]==["--siting-only"]:
        run(siting_only=True)
    elif not sys.argv[1:]:
        run()
    else:
        raise SystemExit("usage: region_coverage.py [--verify | --siting-only]")
