#!/usr/bin/env python3
"""Rebuild hydro.json offline from the study's Geofabrik OSM PBF.

Run from the site root: ../geo/.venv/bin/python scripts/region_hydro.py
Tested GIS environment: osmium 4.3.2, pyproj 3.6.1, shapely 2.0.7.
"""

import argparse
from collections import defaultdict
import hashlib
import json
from pathlib import Path

import osmium
from pyproj import Transformer
import shapely
from shapely.geometry import MultiPolygon, Point, Polygon, box
from shapely.geometry.polygon import orient
from shapely.ops import transform


SITE = Path(__file__).resolve().parents[1]
BASE = SITE / 'public/data/region/base/manifest.json'
PBF = 'south-fed-district-261118.osm.pbf'
PBF_SHA = '7ef0c59d0a6ec92ab9db9634ac3ab1ad12df9f7a3db208b703188a880ef06667'
OSM_TAGS = (('natural', 'water'), ('waterway', 'riverbank'),
            ('landuse', 'reservoir'), ('landuse', 'basin'))
LINEAR_WATERS = ('river', 'stream', 'canal')
MIN_AREA_M2, SIMPLIFY_M, GRID_M = 10_000, 6, 0.1
DON_RELATIONS = {2972, 222610, 1876517, 6194259, 19187436, 1895379}
PROBES = (
    ('Don near central embankment', (39.712, 47.212), True),
    ('Don upstream', (39.754834, 47.213060), True),
    ('Don downstream', (39.603653, 47.178789), True),
    ('Don side channel', (39.592539, 47.202590), True),
    ('Don island (OSM relation 6194259 inner ring)', (39.789739, 47.206211), False),
    ('Central Rostov land', (39.710, 47.236), False),
)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha256_file(path):
    digest = hashlib.sha256()
    with path.open('rb') as f:
        for data in iter(lambda: f.read(1024 * 1024), b''):
            digest.update(data)
    return digest.hexdigest()


def polygon_parts(g):
    if g.is_empty:
        return
    if isinstance(g, Polygon):
        yield g
    else:
        for part in getattr(g, 'geoms', ()):
            yield from polygon_parts(part)


def bbox_hits(points, bounds):
    if not points:
        return False
    west, south, east, north = bounds
    xs, ys = zip(*points)
    return max(xs) >= west and min(xs) <= east and max(ys) >= south and min(ys) <= north


class RelationAudit(osmium.SimpleHandler):
    """Track local candidate water relations that the area assembler might omit."""

    def __init__(self, bounds):
        super().__init__()
        self.bounds = bounds
        self.members = {}
        self.relations_by_way = defaultdict(set)
        self.local_candidates = set()
        self.seen_ways = set()

    def relation(self, relation):
        members = {member.ref for member in relation.members if member.type == 'w'}
        self.members[relation.id] = members
        for ref in members:
            self.relations_by_way[ref].add(relation.id)

    def way(self, way):
        if way.id in self.relations_by_way:
            coords = [(n.lon, n.lat) for n in way.nodes if n.location.valid()]
            if len(coords) == len(way.nodes):
                self.seen_ways.add(way.id)
            if bbox_hits(coords, self.bounds):
                self.local_candidates.update(self.relations_by_way[way.id])


def water_areas(path, frame, project, search_bounds):
    audit = RelationAudit(search_bounds)
    tag_filter = osmium.filter.TagFilter(*OSM_TAGS)
    tag_filter.enable_for(osmium.osm.AREA)
    processor = (osmium.FileProcessor(str(path))
                 .with_areas(osmium.filter.TagFilter(('type', 'multipolygon')),
                             osmium.filter.TagFilter(*OSM_TAGS), audit)
                 .with_filter(osmium.filter.EntityFilter(osmium.osm.AREA | osmium.osm.WAY))
                 .with_filter(audit)
                 .with_filter(osmium.filter.EntityFilter(osmium.osm.AREA))
                 .with_filter(tag_filter))
    assembled_relations = set()
    clipped_relations = set()
    selected = {}
    factory = osmium.geom.WKBFactory()
    for area in processor:
        is_way, osm_id = area.from_way(), area.orig_id()
        if not is_way:
            assembled_relations.add(osm_id)
        if not bbox_hits([(n.lon, n.lat) for ring in area.outer_rings() for n in ring],
                         search_bounds):
            continue
        poly = transform(project, shapely.from_wkb(factory.create_multipolygon(area)))
        if not box(*poly.bounds).intersects(frame):
            continue
        require(poly.is_valid, f'Invalid OSM area {(is_way, osm_id)}: {shapely.is_valid_reason(poly)}')
        parts = list(polygon_parts(poly.intersection(frame)))
        if not parts:
            continue
        if not is_way:
            clipped_relations.add(osm_id)
        is_channel = (area.tags.get('water') in LINEAR_WATERS or
                      area.tags.get('waterway') == 'riverbank')
        if is_channel or sum(p.area for p in parts) >= MIN_AREA_M2:
            selected[is_way, osm_id] = parts

    missing_areas = audit.local_candidates - assembled_relations
    incomplete = {r: sorted(audit.members[r] - audit.seen_ways)
                  for r in sorted(audit.local_candidates)
                  if not audit.members[r] <= audit.seen_ways}
    require(not missing_areas and not incomplete,
            f'Unassembled local water relations: {sorted(missing_areas)}; '
            f'missing member ways or node positions: {incomplete}')
    expected_found = clipped_relations & audit.local_candidates
    require(DON_RELATIONS <= expected_found,
            f'Missing expected Don/side-channel areas: {sorted(DON_RELATIONS - expected_found)}')
    return [p for key in sorted(selected) for p in selected[key]], {
        'localWaterRelationCandidates': len(audit.local_candidates),
        'unassembledLocalWaterRelations': len(missing_areas),
        'incompleteLocalWaterRelations': len(incomplete),
        'clippedWaterRelations': len(clipped_relations),
        'donAndSideChannelRelationIds': sorted(DON_RELATIONS),
        'selectedOsmAreas': len(selected),
    }


def encode_polygons(water):
    polys = sorted(polygon_parts(shapely.normalize(water)),
                   key=lambda p: (-p.area, p.bounds, p.wkb))
    return [[[[round(x, 1) or 0, round(y, 1) or 0] for x, y in ring.coords]
             for ring in (p.exterior, *p.interiors)] for p in (orient(p, sign=1) for p in polys)]


def validate(records, raw, frame, project):
    for rings in records:
        require(all(len(ring) >= 4 and ring[0] == ring[-1] for ring in rings),
                'Encoded ring is unclosed or degenerate')
    polys = [Polygon(rings[0], rings[1:]) for rings in records]
    decoded = MultiPolygon(polys)
    require(decoded.is_valid and not decoded.is_empty, shapely.is_valid_reason(decoded))
    require(all(p.exterior.is_ccw and not any(r.is_ccw for r in p.interiors) for p in polys),
            'Expected counterclockwise shells and clockwise holes')
    raw_polys = list(polygon_parts(raw))
    holes = sum(len(p.interiors) for p in polys)
    require(len(polys) == len(raw_polys) and holes == sum(len(p.interiors) for p in raw_polys),
            'A water component or island was lost in simplification/encoding')
    require(frame.covers(decoded), 'Encoded water extends outside the terrain extent')
    changed = raw.symmetric_difference(decoded).area
    require(changed < .02 * raw.area, 'Excessive change in mapped water area')
    probes = []
    for name, lonlat, wet in PROBES:
        point = Point(project(*lonlat))
        require(frame.contains(point) and raw.contains(point) == wet and decoded.contains(point) == wet,
                f'Water/land probe failed: {name}')
        margin = point.distance(decoded.boundary)
        require(margin > SIMPLIFY_M, f'Probe too close to the mapped shore: {name}')
        if name.startswith('Don island'):
            require(any(Polygon(ring).contains(point) for p in polys for ring in p.interiors),
                    'The Don island is not inside a published hole')
        probes.append(dict(name=name, lonLat=lonlat, water=wet,
                           localXY=[round(v, 2) for v in point.coords[0]],
                           distanceToShoreM=round(margin, 2)))
    return dict(validPolygons=len(polys), invalidPolygons=0, holes=holes, misorientedRings=0,
                closedRingVertices=int(shapely.get_num_coordinates(decoded)), outsideExtentM2=0,
                rawWaterM2=round(raw.area), publishedWaterM2=round(decoded.area),
                symmetricDifferenceM2=round(changed), probes=probes)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--pbf', type=Path, default=SITE.parent / 'geo' / PBF)
    parser.add_argument('--output', type=Path, default=BASE.parent.parent / 'hydro.json')
    args = parser.parse_args()
    digest = sha256_file(args.pbf)
    require(digest == PBF_SHA, f'Unexpected SHA-256 for the pinned OSM snapshot: {digest}')
    with osmium.io.Reader(str(args.pbf)) as reader:
        timestamp = reader.header().get('osmosis_replication_timestamp')

    base = json.loads(BASE.read_bytes())
    crs, extent = base['crs'], base['extent']
    e0, n0 = base['originUTM']
    require(crs == 'EPSG:32637', f'Unexpected terrain CRS: {crs}')
    frame = box(*extent)
    west, south, east, north = extent
    inverse = Transformer.from_crs(crs, 4326, always_xy=True)
    search_bounds = inverse.transform_bounds(west + e0, south + n0, east + e0, north + n0)
    forward = Transformer.from_crs(4326, crs, always_xy=True)

    def project(lon, lat, *_):
        e, n = forward.transform(lon, lat)
        if isinstance(e, (tuple, list)):  # shapely.ops.transform can supply a whole ring
            return [x - e0 for x in e], [y - n0 for y in n]
        return e - e0, n - n0

    parts, audit = water_areas(args.pbf, frame, project, search_bounds)
    raw = shapely.union_all(parts)
    require(raw.is_valid and not raw.is_empty, 'Invalid or missing water after union')
    simplified = raw.simplify(SIMPLIFY_M, preserve_topology=True)
    clipped = shapely.intersection(shapely.set_precision(simplified, GRID_M), frame, grid_size=GRID_M)
    polygons = encode_polygons(clipped)
    stats = {**audit, **validate(polygons, raw, frame, project)}
    data = dict(version=1, crs=crs, originUTM=[e0, n0], extent=extent, polygons=polygons,
                source=dict(name='OpenStreetMap / Geofabrik Southern Federal District',
                            attribution='© OpenStreetMap contributors', license='ODbL-1.0',
                            licenseUrl='https://www.openstreetmap.org/copyright',
                            url=f'https://download.geofabrik.de/russia/south-fed-district/{PBF}',
                            snapshotDate='2026-11-18', replicationTimestamp=timestamp, sha256=digest,
                            filters=dict(areaKinds=['closed way', 'type=multipolygon relation'],
                                         anyOf=[f'{k}={v}' for k, v in OSM_TAGS],
                                         minClippedAreaM2=MIN_AREA_M2,
                                         noMinAreaFor=[f'water={v}' for v in LINEAR_WATERS]
                                         + ['waterway=riverbank']),
                            clip='base/manifest.json extent',
                            simplifyM=SIMPLIFY_M, preserveTopology=True, coordinateGridM=GRID_M),
                validation=stats)
    payload = (json.dumps(data, ensure_ascii=False, separators=(',', ':'), allow_nan=False) + '\n').encode()
    require(len(payload) <= 300 * 1024, 'Hydro payload exceeds 300 KiB')
    args.output.write_bytes(payload)
    print(json.dumps({**stats, 'sourceSha256': digest,
                      'outputSha256': hashlib.sha256(payload).hexdigest(),
                      'outputBytes': len(payload)}, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
