"""Dry-land siting constraints for the municipal coverage calculation."""

import json

import numpy as np
import osmium
import shapely as sh
from scipy.spatial import cKDTree
from shapely.geometry import Point, Polygon, box
from shapely.ops import nearest_points

from region_hydro import OSM_TAGS, PBF_SHA, RelationAudit, bbox_hits, polygon_parts


SHORE_M, SIMPLIFICATION_GUARD_M, AXIS_M, SEPARATION_M = 60, 6, 60, 10
SEARCH_GUARD_M, MUNICIPAL_GUARD_M = .20, .20
UTM_DP, WGS_DP = 3, 8
SHORE_CUTOFF = SHORE_M + SIMPLIFICATION_GUARD_M
WATER_HALO_M = 2000


def exact_water(pbf, extent, origin, to_wgs, project):
    """Same OSM tags and relations as hydro.json; omit no small water areas."""
    x, y = origin
    west, south, east, north = extent
    w, s, e, n = to_wgs.transform_bounds(west + x, south + y, east + x, north + y)
    bounds = (w-.001, s-.001, e+.001, n+.001)
    frame = box(*extent)
    audit = RelationAudit(bounds)
    tag_filter = osmium.filter.TagFilter(*OSM_TAGS)
    tag_filter.enable_for(osmium.osm.AREA)
    processor = (osmium.FileProcessor(str(pbf))
                 .with_areas(osmium.filter.TagFilter(('type', 'multipolygon')),
                             osmium.filter.TagFilter(*OSM_TAGS), audit)
                 .with_filter(osmium.filter.EntityFilter(osmium.osm.WAY | osmium.osm.AREA))
                 .with_filter(audit)
                 .with_filter(osmium.filter.EntityFilter(osmium.osm.AREA))
                 .with_filter(tag_filter))
    factory = osmium.geom.WKBFactory()
    assembled, parts, count = set(), [], 0
    for area in processor:
        if not area.from_way():
            assembled.add(area.orig_id())
        if not bbox_hits([(r.lon, r.lat) for ring in area.outer_rings() for r in ring], bounds):
            continue
        polygon = project(sh.from_wkb(factory.create_multipolygon(area)))
        if not box(*polygon.bounds).intersects(frame):
            continue
        if not polygon.is_valid:
            raise ValueError(f'Invalid source water area {area.orig_id()}: {sh.is_valid_reason(polygon)}')
        ps = list(polygon_parts(polygon.intersection(frame)))
        parts.extend(ps)
        count += bool(ps)
    unassembled = audit.local_candidates - assembled
    missing = {r: sorted(audit.members[r] - audit.seen_ways) for r in audit.local_candidates
               if audit.members[r] - audit.seen_ways}
    if not audit.local_candidates or unassembled or missing:
        raise ValueError(f'Incomplete local OSM water relations: {sorted(unassembled)}, {missing}')
    return sh.union_all(parts), count, len(audit.local_candidates)


class DryLand:
    def __init__(self, hydro_path, pbf, municipality, boundary, axes, origin, to_utm, to_wgs, project):
        hydro = json.loads(hydro_path.read_bytes())
        assert hydro['crs'] == 'EPSG:32637' and np.array_equal(hydro['originUTM'], origin)
        assert hydro['source']['sha256'] == PBF_SHA
        assert hydro['source']['simplifyM'] <= SIMPLIFICATION_GUARD_M
        self.origin, self.to_utm, self.to_wgs = origin, to_utm, to_wgs
        self.published = sh.union_all([Polygon(r[0], r[1:]) for r in hydro['polygons']])
        self.axes = axes
        self.municipality = municipality.intersection(boundary)
        # A clearance to the clipping edge bounds the distance to any omitted
        # water. The larger halo is for certifying the reported shore metric
        # even far inland, not for enlarging the exclusion zone.
        w, s, e, n = self.municipality.union(box(*hydro['extent'])).bounds
        padded_extent = (w-WATER_HALO_M, s-WATER_HALO_M, e+WATER_HALO_M, n+WATER_HALO_M)
        self.window = box(*padded_extent)
        self.exact, self.source_area_count, self.relation_count = exact_water(
            pbf, padded_extent, origin, to_wgs, project)
        assert not self.exact.is_empty and self.exact.is_valid and self.published.is_valid
        inner = self.exact.intersection(box(w-120,s-120,e+120,n+120))
        self.water = sh.union_all([inner, self.published])
        self.shore = self.exact.boundary
        # Chordal buffers are inscribed. Their complement is an optimistic
        # superset of permissible land, for an upper-bound RF feasibility check.
        self.potential = self.municipality.difference(sh.union_all([
            self.water.buffer(SHORE_CUTOFF, quad_segs=32), axes.buffer(AXIS_M, quad_segs=32)]))
        forbidden = sh.union_all([
            self.water.buffer(SHORE_CUTOFF + SEARCH_GUARD_M, quad_segs=32),
            axes.buffer(AXIS_M + SEARCH_GUARD_M, quad_segs=32)])
        self.search = sh.normalize(self.municipality.buffer(-MUNICIPAL_GUARD_M, quad_segs=32)
                                   .difference(forbidden))
        assert self.search.is_valid and not self.search.is_empty
        sh.prepare(self.search)
        sh.prepare(self.municipality)

    def wgs(self, xy):
        x, y = (np.asarray(xy) + self.origin).T
        return np.round(np.array(self.to_wgs.transform(x, y)).T, WGS_DP)

    def roundtrip(self, xy):
        lon, lat = self.wgs(xy).T
        return np.array(self.to_utm.transform(lon, lat)).T - self.origin

    def certify_nearest_water(self, xy):
        margins = []
        for coords in (xy, self.roundtrip(xy)):
            points = sh.points(coords)
            assert np.all(sh.contains(self.window, points))
            margins.append(sh.distance(points, self.window.boundary)-sh.distance(points, self.exact))
        margin = float(np.min(margins))
        assert margin > 0, f'Raw OSM extraction window too small for nearest-water certificate: {margin} m'
        return margin

    def measures(self, xy, check_wgs=False):
        def all_measures(pts):
            return (sh.distance(pts, self.exact), sh.distance(pts, self.published),
                    sh.distance(pts, self.axes), sh.contains(self.municipality, pts))
        exact, published, axis, inside = all_measures(sh.points(xy))
        if check_wgs:
            ex, pub, ax, within = all_measures(sh.points(self.roundtrip(xy)))
            exact = np.minimum(exact, ex)
            published = np.minimum(published, pub)
            axis = np.minimum(axis, ax)
            inside = inside & within
        return exact, published, axis, inside

    @staticmethod
    def compliant(measures):
        exact, published, axis, inside = measures
        return (exact >= SHORE_CUTOFF) & (published >= SHORE_CUTOFF) & (axis > AXIS_M) & inside

    def can_add(self, xy):
        # The inset/search guard exceeds both serialization errors and the
        # maximum chord error of the 128-segment buffer approximations.
        return sh.covers(self.search, sh.points(xy)) & sh.covers(self.search, sh.points(self.roundtrip(xy)))

    def nearest(self, xy, occupied=(), limit=2000):
        """Euclidean nearest land candidate with local separation disks cut out."""
        origin = Point(xy)
        local = self.search.intersection(origin.buffer(limit, quad_segs=48))
        if len(occupied):
            occupied = np.asarray(occupied)
            nearby = occupied[np.linalg.norm(occupied - xy, axis=1) < limit + SEPARATION_M + 1]
            blocks = sh.union_all(sh.buffer(sh.points(nearby), SEPARATION_M + .05, quad_segs=16))
            local = local.difference(blocks)
        if local.is_empty:
            return None
        # Use the nearest point of each component; normalization fixes geometric
        # traversal order. The sub-mm rounding can cross the search chord but
        # exact siting clearances still apply.
        best = None
        for part in polygon_parts(sh.normalize(local)):
            candidate = np.round(nearest_points(origin, part)[1].coords[0], UTM_DP)
            key = (float(np.linalg.norm(candidate-xy)), *candidate)
            if best is None or key < best[0]:
                if self.compliant(self.measures(candidate, check_wgs=True)):
                    if not len(occupied) or np.min(np.linalg.norm(occupied-candidate, axis=1)) >= SEPARATION_M:
                        best = (key, candidate)
        return None if best is None else best[1]

    def summarize(self, xy):
        exact, published, axis, inside = self.measures(xy, check_wgs=True)
        distance = np.minimum(exact, published)
        return dict(count=len(xy), exactWet=int((exact==0).sum()), publishedWet=int((published==0).sum()),
                    wet=int((distance==0).sum()), dryInsideClearance=int(((distance>0)&(distance<SHORE_CUTOFF)).sum()),
                    oldAxisViolation=int((axis<=AXIS_M).sum()), outsideMunicipality=int((~inside).sum()),
                    noncompliant=int((~self.compliant((exact, published, axis, inside))).sum()),
                    minimumExactWaterDistanceM=float(exact.min()),
                    minimumPublishedWaterDistanceM=float(published.min()), minimumAxisDistanceM=float(axis.min()))

    def relocate(self, sites, base_count):
        original = np.round(np.array([s[0] for s in sites]), UTM_DP)
        m = self.measures(original, check_wgs=True)
        valid = self.compliant(m)
        assert len(original) == len(np.unique(original, axis=0))
        assert minimum_spacing(original[valid], self) >= SEPARATION_M
        secured = list(original[valid])
        final = list(original)
        moves = []
        for i in np.flatnonzero(~valid):
            a = original[i]
            b = self.nearest(a, secured)
            if b is None:
                raise ValueError(f'No safe replacement within 2000 m of region-{i+1:04d}')
            x, p, axis, within = (value[i] for value in m)
            cause = []
            if x == 0 or p == 0:
                cause.append('in-water-or-on-shore')
            elif min(x, p) < SHORE_CUTOFF:
                cause.append('inside-shore-clearance')
            if axis <= AXIS_M:
                cause.append('inside-river-axis-clearance')
            if not within:
                cause.append('outside-municipality')
            bx, bp, ba, _ = self.measures(b, check_wgs=True)
            original_xy = sites[i][0]
            lon, lat = self.to_wgs.transform(*(original_xy + self.origin))
            new_lon, new_lat = self.wgs(b)
            moves.append({
                'id': f'region-{i+1:04d}', 'cohort': 'base' if i < base_count else 'legacy-added',
                'reason': ', '.join(cause),
                'from': dict(e=float(original_xy[0]), n=float(original_xy[1]), lat=lat, lon=lon,
                             shoreM=round(float(min(x,p)), 3), wet=bool(min(x,p)==0),
                             centerlineM=round(float(axis), 3)),
                'to': dict(e=float(b[0]), n=float(b[1]), lat=float(new_lat), lon=float(new_lon),
                           shoreM=float(np.floor(min(bx,bp)*10)/10), wet=False,
                           centerlineM=round(float(ba), 3)),
                'displacementM': round(float(np.linalg.norm(b-original_xy)), 3),
                'originalOsmShoreDistanceM': round(float(self.shore.distance(Point(original_xy))), 3),
                'originalWaterClearanceM': [round(float(t), 3) for t in (x,p,axis)],
                'designWaterClearanceM': [round(float(t), 3) for t in (bx,bp,ba)],
            })
            final[i] = b
            secured.append(b)
        repaired = [(xy,*s[1:]) for xy,s in zip(final,sites)]
        return repaired, moves


def minimum_spacing(xy, land):
    if len(xy) < 2:
        return float('inf')
    return min(float(cKDTree(coords).query(coords, k=2)[0][:,1].min())
               for coords in (xy, land.roundtrip(xy)))
