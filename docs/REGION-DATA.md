# Offline municipality dataset

The public site's `public/data/region/base/` bundle covers the actual boundary
of Rostov-on-Don city district (OpenStreetMap relation **964255**), not a set of
sample neighbourhoods. It uses local metres in EPSG:32637: subtract
`[548000, 5234000]` from UTM easting/northing. The bundle is self-hosted;
there are no vendor basemap calls, external runtime dependencies or private
MATLAB binaries in it.

## Inputs and provenance

- Boundary: saved Nominatim `geo/boundary.geojson`, relation 964255, acquired
  2026-11-19. Source © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright),
  ODbL 1.0.
- Buildings: `geo/buildings_relation_corrected.geojson` from the study's
  relation-aware V2 calculation, using the
  [Geofabrik 2026-11-18 snapshot](https://download.geofabrik.de/russia/south-fed-district/south-fed-district-261118.osm.pbf).
  There are **130,653 source geometry records**, not a survey count of
  unique structures. The source retains legacy overlaps between original ways
  and separately adds non-overlapping residuals from building relations.
  Published footprint count is after clipping to the whole municipality.
- Terrain: NASA SRTM-derived `N47E039.hgt`, retained study input from the
  [Skadi public elevation mirror](https://s3.amazonaws.com/elevation-tiles-prod/skadi/N47/N47E039.hgt.gz).
  SRTM is radar-derived elevation, not a local DTM/engineering survey. The
  web bundle contains an independently reprojected elevation grid, not the
  source HGT.
- Context: existing public `public/data/city/city.json` water/major-road lines.
  For the banks of the Don and the other mapped waters, `region/hydro.json`
  uses real closed ways and multipolygon relations from the same
  2026-11-18 Geofabrik OSM extract (© OpenStreetMap contributors, ODbL 1.0).
  Water is not estimated by buffering a centerline.
  The default scene reads the shared-site demand forecast from `region/demand/plan.json`
  and its LTE B20 coverage from `region/demand/coverage.json` and `coverage.bin`
  in the same directory. The latter grid describes the 525- and 563-site networks;
  its percentages are not the fraction of traffic served. The separate 1,188-site
  experiment loads `region/coverage/plan.json` and its own grid only when selected.
  Both use the same local coordinates and corrected baseline. These are synthetic
  sites, not surveyed operator infrastructure.
- `manifest.json` identifies byte-exact inputs with SHA-256; `receipt.json`
  lists output sizes and hashes (the receipt excludes its own hash).

## Formats

All coordinates below are local metres except quantized ring integers.

- `manifest.json`: schema version 1, CRS/origin, municipality extent and
  GeoJSON-shaped local `boundary` MultiPolygon. Tiles use 1 km nominal
  `bounds`; use `footprintBounds` for geometry-wide bounds. URLs are relative
  to the manifest. `counts` distinguishes source records, clipped output
  records, and any source records outside or touching without area.
- `terrain.bin`: 80 m grid, one extra sample past aligned bounds on each
  side. Little-endian **signed** int16 elevation metres; row-major easting
  increasing first, rows increasing **south to north**. `west` and `south`
  are coordinates of the first **sample**, not pixel edges. Clamp local
  queries outside the lattice before bilinear sampling.
- `tiles/*.json`: `{origin:[e0,n0],scale:0.1,buildings:[...]}`. Records are
  `[id,heightMetres,sourceCode,polygons]`, each polygon is `[outer,hole,...]`,
  each ring is a flat list of integer coordinate pairs with **implicit ring
  closure**. Decode as `origin + coordinate * scale`. ID is the stable
  1-based position in the frozen corrected source, not an OSM ID.
  Clip first; assign each independent source record to exactly one tile by
  its pre-quantization interior representative point. Do not trim buildings
  to tile boundaries; true holes and multipart components are encoded.
  Decimetre snap-rounding can alter very small extrema; the receipt counts
  changed hole/part totals and any sub-decimetre record proxies.
- `overview.json`: `{buildings:[[id,eastM,northM,widthM,depthM,heightM,sourceCode],...]}`.
  Up to four largest clipped footprints per occupied tile; approximate boxes
  at actual footprint bounds, not replacements for the detailed buildings.
- `context.json`: `{lines:[['water'|'road',[[east,north],...],name],...]}`.
  This is the existing generalized cartographic context, not a full inventory.
- `../hydro.json` (beside `base/`): `[outer,hole,...]` rings in local
  easting/northing metres, **explicitly closed**. The 213 polygons retain
  26 internal rings, including islands. They are clipped to the rectangular
  map extent, not the municipality or radio-coverage mask. The file records
  source URL, license, PBF checksum, filtering criteria and water/land checks.

Height priority is numeric OSM `height`/`building:height` (metres, recognised
foot notation, or explicit metre units), then valid `building:levels × 3 m`,
then explicit assumptions (3 m auxiliary, 4.5 m detached houses, 15 m
apartments/dormitories, otherwise 6 m). The source code is respectively
`height`, `levels` or `assumed`; none are field-verified.

The published build retains all **130,653** source records in 306 tiles,
including 161 holes and 94 multipart records. Heights comprise 158 explicit
height values, 69,318 level-derived values and 61,177 assumptions. The
clipped area sum is 27.715 km² across the 355.782 km² boundary (the summed
footprints still include legacy overlap); use the receipt's union-based
coverage statistic for actual occupied ground.

## Rebuild and validation

From the study root, with NumPy, Shapely 2 and pyproj installed:

```sh
geo/.venv/bin/python rostov-radio-lab/scripts/region_tiles.py
```

To regenerate the shorelines separately, use the same local PBF and the GIS
environment with pyosmium, pyproj and Shapely:

```sh
geo/.venv/bin/python rostov-radio-lab/scripts/region_hydro.py
```

The script assembles the OSM relations before clipping, simplifies by 6 m
while preserving topology and writes decimetre coordinates. It checks the
Don at several locations and verifies that an island and central Rostov
remain dry. The static site needs only the resulting 119,265-byte JSON file.

The display mask is **not** the only siting input. Every transmitter is
checked against both it and the full, unsimplified OSM water polygons, including
small ponds omitted from the overview. The required distance from either
is 66 m (60 m plus a 6 m simplification allowance). Receivers on mapped water
remain in both B20 coverage grids. See [both planning methods](REGION-COVERAGE.md).

In the 3D view each mapped water polygon has a horizontal surface; holes
remain islands. Its level is estimated from the elevation grid, not a tide
gauge or a hydraulic model. The display terrain is adjusted around water to
avoid drawing hills through the river. Only display relief is multiplied by
six. The raw elevation files, building/mast heights above ground and
terrain used for RF path calculations are unchanged.

For a different study tree, pass `--study-root /path/to/study`. The script
writes only this site's region bundle and an automatically removed staging
directory beside it. The site needs only the public output files to render.

HGT rows run north-to-south and use big-endian signed samples spanning degree
edges inclusively. For each UTM sample, inverse-project, bilinearly sample
the four native HGT neighbours, discard void sentinel −32768 and renormalize;
if all weighted samples are void, use the nearest valid value within the
documented 64-sample search radius or fail rather than invent a height.
`receipt.json` records actual void handling, decoded-vs-native bilinear
checks and maximum integer encoding error. The validator also reconciles
the source/inside/tile ID counts, checks holes and coordinate rings after
serialization, checks representative-point distances in four subareas,
and enforces the per-asset 8 MiB and whole-bundle 100 MiB limits.
The receipt distinguishes the sum of clipped footprint areas (legacy source
overlaps remain) from the exact planar union of clipped source geometry,
used for ground coverage relative to the projected boundary area. These
are source-derived geometry statistics, not metadata estimates or a survey.
