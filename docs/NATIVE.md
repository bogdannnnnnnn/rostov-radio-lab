# Public evidence from MATLAB `coverage` and `sinr`

All 12 requested slots are filled by **new public-safe renderings of actual
MATLAB R2024a `propagationData`**. They are **not screenshots of Site Viewer**.
No Esri/Vantor or other basemap image or pixel is read or copied. Every panel
is drawn on an authored neutral coordinate grid. The SRTM elevation asset
is used by MATLAB's calculation only; its raster is not published here.

The renderer plots each actual returned latitude, longitude and scalar
without resampling, filling holes, clipping observations to circles, or
interpolating colours between the returned points. The continuous legend
maps displayed colours; values beyond its displayed bounds saturate to
the end colours, but the original values in the CSV are unchanged.
Gray circles are the **nominal horizontal `MaxRange` of 1,000 m** per
physical site, not field contours, estimates of cell radius, or
propagation limits. Some returned observations are outside that schematic
union. Every panel for a given role has the same extent; it includes both
the complete union and every returned sample, with 350 m padding. The
traced gray circles are geographic context only; plots are north-up with
equal scales, a 500 m bar, and an identified site marker.

## What MATLAB computed

- Original role A/B/C calibrated sector CSVs (57 sectors at 19 physical
  locations each), no additional gain adjustment. Original frequencies,
  sector orientation/downtilt, BS and UE heights, receiver gain and
  full-band noise match the frozen calibrated capture experiment.
- Same native relative `phased.CustomAntennaElement` pattern and public
  MATLAB `txsite` construction.
- Native Close-in (exponent 3.908, d0=9.79431265 m, `Sigma=realmin`) and
  Longley–Rice with the original local SRTM DTED tile registered via
  `addCustomTerrain`. The terrain name is passed directly as `Map`.
- `coverage` returns received `Power` in dBm; `sinr` returns full-cochannel
  `SINR` in dB (no loaded-neighbor correction). Both were called with an
  output argument, returning native `propagationData` rather than drawing
  a viewer window.
- Requested `Resolution=200` m and `MaxRange=1000` m. These are native
  arguments, **not a promise that every returned latitude/longitude is
  spaced exactly 200 m**. The solver returned unequal numbers/densities for
  different fields, visibly including denser LR samples. No number is
  padded to make a common grid or replaced by the independent 50 m grids.

| Role | Power CI | SINR CI | Power LR | SINR LR |
|---|---:|---:|---:|---:|
| A | 969 | 969 | 4090 | 3740 |
| B | 368 | 368 | 1566 | 1362 |
| C | 208 | 208 | 866 | 672 |

`public/data/native/manifest.json` identifies every figure, source CSV,
count, raster SHA-256, scalar CSV SHA-256, role calibration and sector CSV
hashes, frequency, receiver settings and bounds. `*.csv` is the unedited
MATLAB table, not a reconstruction from a screenshot.

## Reproduce from the source lab root

The licensed MATLAB R2024a installation must have the same RF and phased
toolboxes, the frozen `results/rev4/calibrated/` inputs, and the original
DTED tile in `results/maps/terrain/`. Python uses NumPy, Pillow and
Matplotlib. The existing source-lab `geo/.venv` is sufficient.

```sh
export LAB3_NATIVE_EXPORT_DIR="$(mktemp -d)"
matlab -batch 'addpath("rostov-radio-lab/scripts"); native_public_export'
geo/.venv/bin/python rostov-radio-lab/scripts/native_public_render.py "$LAB3_NATIVE_EXPORT_DIR"
```

These public plots intentionally show data points rather than the
proprietary viewer's painted layer. The original viewer's labels and
basemap are neither evidence inputs to this pipeline nor browser assets.
