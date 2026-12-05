# Quarter ray geometry — native MATLAB R2024a

`public/data/quarter/rays.json` exports real geographic `comm.Ray` objects:
TX, the ordered `Interactions(i).Location` waypoints, and RX. Native
interaction types (`Reflection`, `Diffraction`), `PathLoss` (dB), and
`PropagationDelay` (seconds) are exported directly. A line-of-sight ray has
no interactions. No paths are inferred from signal levels or pixels.

## Coordinates and receiver identity

The origin matches `quarter.json`: `[47.23608545, 39.70569565]`.
The horizontal coordinates use the same local metres-per-degree transform
as that file (`east = Δlon × 111320 × cos(origin latitude)`,
`north = Δlat × 111320`). Height is the **unmodified** third coordinate
of each native geographic location, in metres relative to the WGS84
ellipsoid per the [`comm.Ray` documentation](https://www.mathworks.com/help/comm/ref/comm.ray.html).
In this `Terrain='none'` scene the nominal ground is zero; these are neither
DEM heights nor a chart-dependent vertical exaggeration. TX/UE inputs
are 25 m / 1.5 m AGL, and a native location may have tiny conversion
residuals (for example 24.999983 m, not a forced 25).

Receiver `index` is zero-based in the original `raytracing_block.csv`
row order (excluding its header), also the public quarter receiver order.
The saved MAT receiver is **index 0**, `[47.2332445, 39.7008445]`,
with **12** native rays. Coordinates are checked against the original and
public CSVs, and the original OSM is byte-checked against the public OSM.

## Provenance and reproduction

The exporter loads `sampleRays`, `tx`, `sampleRx` (or `rx`), and `c`
from the frozen `results/maps/C/rays_sample.mat` directly in MATLAB.
The optional single replay uses the same OSM building model, no terrain,
native SBR with at most two reflections and one diffraction, 3.5 GHz,
isotropic antennas and original TX power, as in `lab3_maps.m`.
No tiles, screenshots or native viewer pixels are exported.

The replay is promoted to the public 81-receiver dataset **only** if all
counts match the frozen CSV, including seven explicit empty arrays, and
every saved sample ray has a one-to-one replay match in ordered vertices,
interaction types, loss and delay. Tolerances are 1 mm per local vertex
component, 0.0001 dB, and 10 ps, regardless of native path array order.
The saved sample itself is retained for index 0 even after a successful
replay. A scope of `frozen-sample-only` has no geometry for omitted
receivers; omission must not be interpreted as a zero-path result.

**Published result:** the single replay agreed for all 81 receiver counts;
the dataset contains 2,174 native paths and seven empty receivers. The
independently replayed sample's 12 paths matched the saved objects with
zero difference in exported vertices, path loss and delay. The remaining
80 receivers are verified by count, not by comparison with archived
per-path geometry (the archive does not contain it).

From the source project root with MATLAB R2024a and its source inputs:

```matlab
addpath('rostov-radio-lab/scripts')
quarter_export_rays(true)  % one native replay; false for frozen sample only
```

`rays.json` includes native version, portable source identities and hashes,
simulation setup, replay status and checks. `rays-validation.txt` records
the native run.
