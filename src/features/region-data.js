import { prepareWaterTerrain } from "./region-water";

export const regionBase = `${import.meta.env.BASE_URL}data/region/`;
const matchingFrame = (manifest, plan) => plan.epsg === 32637 && manifest.crs === "EPSG:32637" &&
  Array.isArray(plan.originUTM) && plan.originUTM.length === 2 &&
  plan.originUTM.every((value, i) => value === manifest.originUTM[i]);

export async function regionFetch(path, signal, binary = false) {
  const response = await fetch(regionBase + path, { signal });
  if (!response.ok) throw new Error(`Не удалось загрузить ${path}`);
  return binary ? response.arrayBuffer() : response.json();
}

export function heightAt(t, east, north) {
  const x = Math.max(0, Math.min(t.cols - 1, (east - t.west) / t.step));
  const y = Math.max(0, Math.min(t.rows - 1, (north - t.south) / t.step));
  const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(t.cols - 1, x0 + 1), y1 = Math.min(t.rows - 1, y0 + 1);
  const value = (a, b) => { const h = t.values[b * t.cols + a]; return h === -32768 ? 0 : h; };
  const dx = x - x0, dy = y - y0;
  // Match the exact diagonal and triangles in the rendered elevation mesh.
  return dx + dy <= 1
    ? value(x0, y0) * (1 - dx - dy) + value(x1, y0) * dx + value(x0, y1) * dy
    : value(x1, y1) * (dx + dy - 1) + value(x0, y1) * (1 - dx) + value(x1, y0) * (1 - dy);
}

export async function loadRegion(signal) {
  const [manifest, plan] = await Promise.all([
    regionFetch("base/manifest.json", signal),
    regionFetch("demand/plan.json", signal),
  ]);
  if (manifest.version !== 1 || plan.version !== 1 || plan.kind !== "demand" || !matchingFrame(manifest, plan)) throw new Error("Версия или система координат данных не совпадает");
  // An unresponsive optional layer must not leave the entire map loading forever.
  const coverageController = new AbortController();
  const stopCoverage = () => coverageController.abort();
  signal?.addEventListener("abort", stopCoverage, { once: true });
  if (signal?.aborted) stopCoverage();
  const coverageTimeout = setTimeout(stopCoverage, 4000);
  const [buffer, overview, context, optionalHydro, demandCoverage] = await Promise.all([
    regionFetch(`base/${manifest.terrain.url}`, signal, true),
    regionFetch(`base/${manifest.overview.url}`, signal),
    regionFetch("base/context.json", signal),
    regionFetch("hydro.json", signal).catch(() => null),
    loadDemandCoverage(manifest, plan, coverageController.signal).catch(error => {
      if (signal?.aborted) throw error;
      return null;
    }).finally(() => { clearTimeout(coverageTimeout); signal?.removeEventListener("abort", stopCoverage); }),
  ]);
  const t = manifest.terrain;
  if (buffer.byteLength !== t.cols * t.rows * 2) throw new Error("Размер файла рельефа не соответствует описанию");
  const view = new DataView(buffer);
  const values = new Int16Array(t.cols * t.rows);
  for (let i = 0; i < values.length; i++) values[i] = view.getInt16(i * 2, true);
  const hydro = optionalHydro?.version === 1 && optionalHydro.crs === manifest.crs &&
    Array.isArray(optionalHydro.polygons) && Array.isArray(optionalHydro.originUTM) &&
    optionalHydro.originUTM.every((v, i) => v === manifest.originUTM[i]) ? optionalHydro : null;
  const water = prepareWaterTerrain({ ...t, values }, hydro);
  return { manifest, plan, overview, context, hydro, waterLevels: water.levels, terrain: water.terrain,
    grid: demandCoverage?.grid ?? null, demandCoverage };
}

/** Independent B20 geographic reach; never read demand max-flow as RF reach. */
export async function loadDemandCoverage(manifest, demandPlan, signal) {
  const layer = await regionFetch("demand/coverage.json", signal);
  const grid = layer.grid;
  const expected = { baseDL: 1, baseUL: 2, baseTwoWay: 4, forecastDL: 8, forecastUL: 16, forecastTwoWay: 32, outside: 255 };
  if (layer.version !== 1 || layer.kind !== "demand-coverage" || !matchingFrame(manifest, layer) ||
      !grid || typeof grid.url !== "string" || !/^[a-zA-Z0-9._-]+$/.test(grid.url) ||
      !Number.isInteger(grid.cols) || grid.cols <= 0 || !Number.isInteger(grid.rows) || grid.rows <= 0 ||
      !Number.isFinite(grid.step) || grid.step <= 0 || !Number.isFinite(grid.west) || !Number.isFinite(grid.south) ||
      !Object.entries(expected).every(([key, value]) => grid.legend?.[key] === value) ||
      !["base", "forecast"].every(name => layer.scenarios?.[name]?.count === demandPlan.scenarios?.[name]?.count &&
        ["DL", "UL", "twoWay"].every(key => {
          const stats = layer.scenarios[name][key];
          return Number.isInteger(stats?.rasterCovered) && stats.rasterCovered >= 0 &&
            Number.isInteger(stats?.rasterUncovered) && stats.rasterUncovered >= 0;
        }))) throw new Error("Слой покрытия не соответствует плану или системе координат");
  const bytes = await regionFetch(`demand/${grid.url}`, signal, true);
  if (bytes.byteLength !== grid.cols * grid.rows) throw new Error("Размер слоя покрытия не соответствует описанию");
  return { ...layer, grid: { ...grid, values: new Uint8Array(bytes) } };
}

/** Separate optional experiment: never load its RF grid with the demand plan. */
export async function loadRegionExperiment(base, signal) {
  const plan = await regionFetch("coverage/plan.json", signal);
  if (plan.version !== 1 || !plan.grid?.url || !matchingFrame(base.manifest, plan)) throw new Error("Версия или система координат опыта покрытия не совпадает");
  const bytes = await regionFetch(`coverage/${plan.grid.url}`, signal, true);
  if (bytes.byteLength !== plan.grid.cols * plan.grid.rows) throw new Error("Размер сетки покрытия не соответствует описанию");
  return { ...base, plan, grid: { ...plan.grid, values: new Uint8Array(bytes) } };
}
