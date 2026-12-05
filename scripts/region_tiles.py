#!/usr/bin/env python3
"""Build the offline region bundle only. Requires numpy, pyproj and Shapely 2."""

import argparse
from collections import Counter, defaultdict
import hashlib
import json
import math
from pathlib import Path
import re
import tempfile

import numpy as np
from pyproj import Transformer
import shapely
from shapely.geometry import MultiPolygon, Point, Polygon, box, shape
from shapely.ops import transform


SITE = Path(__file__).resolve().parents[1]
ORIGIN = (548000, 5234000)
STEP, TILE, SCALE = 80, 1000, 0.1
HGT_WEST, HGT_NORTH = 39, 48
FORWARD = Transformer.from_crs(4326, 32637, always_xy=True)
INVERSE = Transformer.from_crs(32637, 4326, always_xy=True)
HEIGHT = re.compile(r"""^\s*(\d+(?:[.,]\d+)?)\s*(m|metres?|meters?|ft|feet|foot|')?\s*$""", re.I)
FEET_INCHES = re.compile(r"""^\s*(\d+)\s*'\s*(\d+(?:[.,]\d+)?)\s*(?:"|in)?\s*$""")
LEVELS = re.compile(r"^\s*\d+(?:[.,]\d+)?\s*$")


def local(lon, lat, *_):
    e, n = FORWARD.transform(lon, lat)
    return np.asarray(e) - ORIGIN[0], np.asarray(n) - ORIGIN[1]


def digest(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest() if hasattr(hashlib, 'file_digest') else hash_stream(f)


def hash_stream(f):
    h = hashlib.sha256()
    for data in iter(lambda: f.read(1024 * 1024), b''):
        h.update(data)
    return h.hexdigest()


def dump(path, obj):
    path.write_text(json.dumps(obj, ensure_ascii=False, separators=(',', ':'), allow_nan=False), encoding='utf-8')


def polygons(g):
    if g.is_empty:
        return []
    if g.geom_type == 'Polygon':
        return [g]
    return [p for child in getattr(g, 'geoms', ()) for p in polygons(child)]


def height(props):
    for key in ('height', 'building:height'):
        raw = str(props.get(key, ''))
        if m := FEET_INCHES.fullmatch(raw):
            metres = int(m[1]) * 0.3048 + float(m[2].replace(',', '.')) * 0.0254
        elif m := HEIGHT.fullmatch(raw):
            metres = float(m[1].replace(',', '.')) * (0.3048 if (m[2] or '').lower() in {'ft', 'feet', 'foot', "'"} else 1)
        else:
            continue
        if 0 < metres <= 400:
            return round(metres, 3), 'height'
    raw = str(props.get('building:levels', ''))
    if LEVELS.fullmatch(raw) and 0 < (levels := float(raw.replace(',', '.'))) <= 100:
        return round(levels * 3, 3), 'levels'
    b = props.get('building')
    return (3 if b in {'garage', 'garages', 'shed', 'hut', 'roof', 'kiosk', 'greenhouse'}
            else 4.5 if b in {'house', 'detached', 'semidetached_house', 'cabin', 'bungalow'}
            else 15 if b in {'apartments', 'dormitory'} else 6), 'assumed'


def terrain(path, output, extent):
    size = path.stat().st_size
    side = math.isqrt(size // 2)
    if side not in (1201, 3601) or size != 2 * side**2:
        raise ValueError(f'Unsupported HGT dimensions: {size} bytes')
    a = np.memmap(path, mode='r', dtype='>i2', shape=(side, side))
    west, south = (math.floor(v / STEP) * STEP - STEP for v in extent[:2])
    east, north = (math.ceil(v / STEP) * STEP + STEP for v in extent[2:])
    xs, ys = np.arange(west, east + 1, STEP), np.arange(south, north + 1, STEP)
    xx, yy = np.meshgrid(xs, ys)
    lon, lat = INVERSE.transform(xx + ORIGIN[0], yy + ORIGIN[1])
    cx = (lon - HGT_WEST) * (side - 1)
    ry = (HGT_NORTH - lat) * (side - 1)
    assert cx.min() >= 0 and cx.max() < side - 1 and ry.min() >= 0 and ry.max() < side - 1
    iy, ix = np.floor(ry).astype(int), np.floor(cx).astype(int)
    u, v = cx - ix, ry - iy
    vals = np.stack((a[iy, ix], a[iy, ix+1], a[iy+1, ix], a[iy+1, ix+1]))
    weights = np.array(((1-u)*(1-v), u*(1-v), (1-u)*v, u*v))
    valid = vals != -32768
    denominator = np.sum(weights * valid, axis=0)
    z = np.divide(np.sum(weights * vals * valid, axis=0), denominator,
                  out=np.zeros_like(u), where=denominator > 0)
    fallback = np.argwhere(denominator == 0)
    for i, j in fallback:
        r, c = int(round(ry[i, j])), int(round(cx[i, j]))
        for radius in (2, 4, 8, 16, 32, 64):
            r0, c0 = max(0, r-radius), max(0, c-radius)
            rr, cc = np.where(a[r0:r+radius+1, c0:c+radius+1] != -32768)
            if len(rr):
                rr, cc = rr+r0, cc+c0
                k = ((rr-ry[i,j])**2 + (cc-cx[i,j])**2).argmin()
                z[i,j] = a[rr[k], cc[k]]
                break
        else:
            raise ValueError('HGT data void exceeds 64-sample fallback')
    encoded = np.rint(z).astype('<i2')
    encoded.tofile(output / 'terrain.bin')
    decoded = np.fromfile(output / 'terrain.bin', dtype='<i2').reshape(z.shape)
    error = float(np.abs(z - decoded).max())
    assert error <= 0.500000001 and decoded.size * 2 == (output / 'terrain.bin').stat().st_size
    # Independently evaluate the four georeferenced HGT samples for fixed output nodes.
    checks = []
    for ri, ci in [(5, 5), (len(ys)//4, len(xs)//4), (len(ys)//2, len(xs)//2),
                   (3*len(ys)//4, 3*len(xs)//4), (len(ys)-6, len(xs)-6)]:
        r, c = float(ry[ri,ci]), float(cx[ri,ci])
        points = [(math.floor(r)+i, math.floor(c)+j) for i in range(2) for j in range(2)]
        native = [(int(a[i,j]), (1-abs(r-i))*(1-abs(c-j))) for i,j in points]
        native = [(m,w) for m,w in native if m != -32768 and w > 0]
        expected = sum(m*w for m,w in native)/sum(w for m,w in native) if native else None
        err = None if expected is None else float(decoded[ri,ci]) - expected
        assert err is None or abs(err) <= 0.500000001
        checks.append({'xy': [int(xs[ci]), int(ys[ri])], 'lonLat': [lon[ri,ci], lat[ri,ci]],
                       'hgtBilinearM': expected, 'decodedM': int(decoded[ri,ci]), 'errorM': err})
    return dict(url='terrain.bin', cols=len(xs), rows=len(ys), west=west, south=south, step=STEP,
                minM=int(decoded.min()), maxM=int(decoded.max()), order='rows-south-to-north', encoding='int16-le-m'), {
                'nativeSide': side, 'nativeEncoding': 'int16-be-m; north to south; point samples at inclusive degree edges',
                'voidSamplesInStencil': int((~valid).sum()), 'partialVoidOutputNodes': int(((~valid).any(axis=0) & (denominator>0)).sum()),
                'nearestValidFallbackNodes': len(fallback), 'maximumQuantizationErrorM': error, 'samples': checks}


def ring_coords(ring, ox, oy):
    arr = np.rint((np.asarray(ring.coords)[:-1, :2] - [ox, oy]) / SCALE).astype('int64')
    return arr.reshape(-1).tolist()


def building_tiles(features, city, out):
    stats = Counter()
    (out / 'tiles').mkdir()
    groups, overview_groups = defaultdict(list), defaultdict(list)
    kept_area, quant_area = 0., 0.
    anchors, area_geometries = [], []
    values = Counter()
    GEOM_CHUNK = 4096
    for start in range(0, len(features), GEOM_CHUNK):
        batch = features[start:start+GEOM_CHUNK]
        geoms = np.array([transform(local, shape(f['geometry'])) for f in batch], dtype=object)
        assert shapely.is_valid(geoms).all(), 'Unexpected invalid corrected source footprint'
        hits = shapely.intersects(city, geoms)
        clipped = shapely.intersection(city, geoms[hits])
        for i, g in zip(np.flatnonzero(hits), clipped):
            f = batch[int(i)]
            ps = polygons(g)
            if not ps:
                stats['boundaryTouchesWithoutArea'] += 1
                continue
            g = MultiPolygon(ps)
            pt = g.representative_point()
            ox, oy = math.floor(pt.x / TILE)*TILE, math.floor(pt.y / TILE)*TILE
            cleaned = polygons(shapely.set_precision(g, SCALE))
            qa = sum(p.area for p in cleaned)
            # Never silently drop a source record. A sub-grid fragment cannot be
            # represented literally by integer decimetres; emit a flagged proxy.
            if not cleaned:
                x, y = round(pt.x/SCALE)*SCALE, round(pt.y/SCALE)*SCALE
                cleaned = [box(x, y, x+SCALE, y+SCALE)]
                stats['subDecimetreRecordProxies'] += 1
                qa = SCALE**2
            inner_before = sum(len(p.interiors) for p in ps)
            inner_after = sum(len(p.interiors) for p in cleaned)
            stats['holesBeforeQuantization'] += inner_before
            stats['holesEncoded'] += inner_after
            stats['multipartEncoded'] += int(len(cleaned)>1)
            stats['multipartBeforeQuantization'] += int(len(ps)>1)
            area = float(g.area)
            kept_area += area
            area_geometries.append(g)
            quant_area += qa
            metres, code = height(f['properties'])
            values[code] += 1
            bid = start + int(i) + 1
            x0,y0,x1,y1 = g.bounds
            record = [bid, metres, code, [[ring_coords(r, ox, oy) for r in (p.exterior, *p.interiors)] for p in cleaned]]
            groups[(ox,oy)].append(record)
            anchors.append((bid, pt.x, pt.y))
            overview_groups[(ox,oy)].append((area, [
                bid, round((x0+x1)/2,1), round((y0+y1)/2,1), round(x1-x0,1), round(y1-y0,1), metres, code]))
        stats['bboxDisjointOrOutside'] += int((~hits).sum())
    tiles, overview = [], []
    ids = set()
    tile_holes = tile_parts = 0
    for (ox,oy), records in sorted(groups.items()):
        ident = f'{ox//TILE}_{oy//TILE}'
        url = f'tiles/{ident}.json'
        dump(out/url, {'origin':[ox,oy], 'scale':SCALE, 'buildings':records})
        # Round-trip contract checks, including stable one-tile assignment,
        # integer ring lengths, extents including out-of-tile footprints.
        decoded = json.loads((out/url).read_bytes())
        bounds = [math.inf, math.inf, -math.inf, -math.inf]
        for bid, metres, code, ps in decoded['buildings']:
            assert bid not in ids and metres > 0 and code in ('height', 'levels', 'assumed')
            ids.add(bid)
            tile_parts += int(len(ps)>1)
            for rings in ps:
                tile_holes += len(rings)-1
                for ring in rings:
                    assert len(ring)>=6 and len(ring)%2==0 and all(type(v) is int for v in ring)
                    bounds = [min(bounds[0], ox + SCALE*min(ring[::2])), min(bounds[1], oy + SCALE*min(ring[1::2])),
                              max(bounds[2], ox + SCALE*max(ring[::2])), max(bounds[3], oy + SCALE*max(ring[1::2]))]
        tiles.append({'id':ident,'url':url,'bounds':[ox,oy,ox+TILE,oy+TILE],'count':len(records),
                      'footprintBounds':[round(v,1) for v in bounds]})
        candidates = sorted(overview_groups[(ox,oy)], key=lambda x:(-x[0],x[1][0]))
        overview += [v for _,v in candidates[:4]]
    assert stats['holesEncoded']==tile_holes and stats['multipartEncoded']==tile_parts
    assert len(ids) == len(anchors) == sum(t['count'] for t in tiles)
    assert len(ids)+stats['bboxDisjointOrOutside']+stats['boundaryTouchesWithoutArea']==len(features)
    for bid,x,y in anchors:
        assert bid in ids and city.covers(Point(x,y))
    dump(out/'overview.json', {'buildings':overview})
    nearest = []
    coords = np.array(anchors)
    for name, lon, lat in [('west',39.625,47.246),('north',39.71,47.295),('centre',39.705,47.236),('east',39.783,47.245)]:
        x,y = local(lon,lat)
        ds = np.hypot(coords[:,1]-x, coords[:,2]-y)
        v = coords[ds.argmin()]
        assert ds.min() < 500
        nearest.append({'subarea':name,'lonLat':[lon,lat],'id':int(v[0]),
                        'distanceToFootprintRepresentativeM':round(float(ds.min()),3)})
    union_area = float(shapely.union_all(area_geometries).area)
    assert 0 < union_area <= kept_area < city.area and abs(kept_area-quant_area)/kept_area < .001
    receipt = {**stats,'sourceRecords':len(features),'publishedClippedRecords':len(ids),'tiles':len(tiles),
               'overviewRecords':len(overview),'heightSources':dict(values),'clippedFootprintSumM2':kept_area,
               'clippedFootprintUnionM2':union_area,'buildingGroundCoverageFraction':union_area/city.area,
               'encodedFootprintSumM2':quant_area,'nearestBuildingTests':nearest}
    for k in ('boundaryTouchesWithoutArea','bboxDisjointOrOutside','subDecimetreRecordProxies'):
        receipt.setdefault(k,0)
    return tiles, receipt


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--study-root',type=Path,default=SITE.parent)
    args = ap.parse_args()
    root = args.study_root.resolve()
    city_file = SITE/'public/data/city/city.json'
    paths = {'boundary':root/'geo/boundary.geojson','buildings':root/'geo/buildings_relation_corrected.geojson',
             'terrain':root/'results/maps/terrain/N47E039.hgt','cityLayers':city_file}
    source = {k:{'path':str(v.relative_to(root)) if v.is_relative_to(root) else str(v.relative_to(SITE)),
                 'sha256':digest(v),'bytes':v.stat().st_size} for k,v in paths.items()}
    feature = json.loads(paths['boundary'].read_bytes())['features'][0]
    assert feature['properties']['osm_id']==964255
    city = transform(local,shape(feature['geometry']))
    assert city.is_valid
    extent = [math.floor(city.bounds[0]),math.floor(city.bounds[1]),math.ceil(city.bounds[2]),math.ceil(city.bounds[3])]
    boundary = {'type':'MultiPolygon','coordinates':[[[[round(x,3),round(y,3)] for x,y in r.coords]
                for r in (poly.exterior,*poly.interiors)] for poly in polygons(city)]}
    area = city.area/1e6
    assert abs(area-355.7822635544)<0.001
    layers = json.loads(city_file.read_bytes())
    target = SITE/'public/data/region/base'
    target.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='.region-base-',dir=target.parent) as tmp:
        out = Path(tmp)
        ter, tr = terrain(paths['terrain'],out,extent)
        features = json.loads(paths['buildings'].read_bytes())['features']
        assert len(features)==130653, 'Expected frozen corrected source'
        tiles, counts = building_tiles(features,city,out)
        lines = []
        for kind,coords,name in layers['context']['lines']:
            if kind not in ('water','road') or len(coords)<2:
                continue
            xy = np.column_stack(local(*np.asarray(coords).T)).round(1).tolist()
            lines.append([kind,xy,name])
        dump(out/'context.json',{'lines':lines})
        counts['contextLines'] = len(lines)
        counts['contextByKind'] = dict(Counter(r[0] for r in lines))
        manifest = {'version':1,'crs':'EPSG:32637','originUTM':list(ORIGIN),'extent':extent,
                    'terrain':ter,'boundary':boundary,'tiles':tiles,'counts':counts,'sources':source,
                    'overview':{'url':'overview.json','count':counts['overviewRecords'],'method':'up to four largest clipped footprints per occupied tile; approximate real bounds, not full geometry'},
                    'context':{'url':'context.json','count':len(lines)},
                    'heightRules':{'height':'numeric metres, common metre/foot units or feet and inches; >0 and <=400m',
                                   'levels':'numeric building:levels, >0 and <=100, times 3m',
                                   'assumed':'3m small auxiliary, 4.5m detached houses, 15m apartments/dormitory, otherwise 6m; not surveyed'},
                    'boundaryRelation':964255,'boundaryAreaKm2':area,'receipt':{'url':'receipt.json'},
                    'attribution':['© OpenStreetMap contributors, ODbL 1.0; Geofabrik 2026-11-18 building snapshot',
                                   'NASA SRTM 1 arc-second HGT; source details in REGION-DATA.md']}
        dump(out/'manifest.json',manifest)
        assets = {str(f.relative_to(out)):{'bytes':f.stat().st_size,'sha256':digest(f)}
                  for f in sorted(out.rglob('*')) if f.is_file()}
        receipt = {'status':'PASS','boundaryAreaKm2':area,'counts':counts,'terrainChecks':tr,'assets':assets,
                   'datasetBytesExcludingReceipt':sum(v['bytes'] for v in assets.values()),
                   'largestAsset':max(assets,key=lambda v: assets[v]['bytes']),
                   'largestTile':max((t['url'] for t in tiles),key=lambda v:assets[v]['bytes'])}
        dump(out/'receipt.json',receipt)
        assert max(v['bytes'] for v in assets.values()) < 8*1024**2
        assert receipt['datasetBytesExcludingReceipt']+(out/'receipt.json').stat().st_size < 100*1024**2
        target.mkdir(exist_ok=True)
        # A first local draft emitted a duplicate plan file; the canonical
        # public design-site source is coverage/plan.json, not this bundle.
        (target/'antennas.json').unlink(missing_ok=True)
        if (target/'tiles').exists():
            for f in (target/'tiles').glob('*.json'):
                if not (out/'tiles'/f.name).exists(): f.unlink()
        (target/'tiles').mkdir(exist_ok=True)
        for f in sorted(out.rglob('*')):
            if f.is_file() and f.name!='manifest.json':
                f.replace(target/f.relative_to(out))
        (out/'manifest.json').replace(target/'manifest.json')
    print(json.dumps({k:v for k,v in receipt.items() if k != 'assets'},ensure_ascii=False,indent=2))


if __name__ == '__main__':
    main()
