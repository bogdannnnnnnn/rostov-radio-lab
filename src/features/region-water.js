// Presentation-only conditioning of SRTM around exact OSM water polygons.
// Levels are per-polygon medians of raster samples, not surveyed water levels.
// Returns a polygon index, or -1 on dry land. A shoreline is treated as water;
// holes are dry, except for their boundary. No site positions are modified.
export function waterAt(hydro, east, north) {
  const inside = ring => {
    let contained = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [x, y] = ring[i], [u, v] = ring[j];
      const cross = (east - x) * (v - y) - (north - y) * (u - x);
      if (Math.abs(cross) < 1e-7 && east >= Math.min(x, u) - 1e-8 && east <= Math.max(x, u) + 1e-8 &&
          north >= Math.min(y, v) - 1e-8 && north <= Math.max(y, v) + 1e-8) return 2;
      if ((y > north) !== (v > north) && east < (u - x) * (north - y) / (v - y) + x) contained = !contained;
    }
    return contained ? 1 : 0;
  };
  if (!hydro?.polygons) return -1;
  for (let i = 0; i < hydro.polygons.length; i++) {
    const [outer, ...holes] = hydro.polygons[i];
    if (!outer?.length) continue;
    const outerHit = inside(outer);
    if (!outerHit) continue;
    if (outerHit === 2) return i;
    let hole = false;
    for (const ring of holes) {
      const hit = inside(ring);
      if (hit === 2) return i;
      if (hit === 1) { hole = true; break; }
    }
    if (!hole) return i;
  }
  return -1;
}

export function prepareWaterTerrain(terrain, hydro) {
  if (!hydro?.polygons?.length) return { terrain, levels: [] };
  const { cols, rows, west, south, step } = terrain, factor = 4;
  const canvas = document.createElement("canvas");
  canvas.width = cols * factor; canvas.height = rows * factor;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  hydro.polygons.forEach((polygon, index) => {
    ctx.beginPath();
    for (const ring of polygon) {
      ring.forEach(([e, n], i) => {
        const x = (e - west) / step * factor, y = (n - south) / step * factor;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.closePath();
    }
    const id = index + 1;
    ctx.fillStyle = `rgb(${id & 255},${(id >> 8) & 255},${(id >> 16) & 255})`;
    ctx.fill("evenodd");
  });
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const ids = new Int32Array(cols * rows).fill(-1);
  const samples = hydro.polygons.map(() => []);
  for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
    const k = row * cols + col, p = ((row * factor) * canvas.width + col * factor) * 4;
    if (pixels[p + 3] < 250) continue;
    const id = pixels[p] + (pixels[p + 1] << 8) + (pixels[p + 2] << 16) - 1;
    const h = terrain.values[k];
    if (id >= 0 && id < samples.length && h !== -32768) { ids[k] = id; samples[id].push(h); }
  }
  const levels = samples.map((values, i) => {
    if (!values.length) {
      // Tiny polygons may not contain an 80 m grid point; use their real shore.
      for (const [e, n] of hydro.polygons[i][0]) {
        const col = Math.max(0, Math.min(cols - 1, Math.round((e - west) / step)));
        const row = Math.max(0, Math.min(rows - 1, Math.round((n - south) / step)));
        const h = terrain.values[row * cols + col];
        if (h !== -32768) values.push(h);
      }
    }
    values.sort((a, b) => a - b);
    return values.length ? values[Math.floor(values.length / 2)] : 0;
  });
  const values = new Float32Array(terrain.values.length);
  for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
    const k = row * cols + col, original = terrain.values[k] === -32768 ? 0 : terrain.values[k];
    let best = Infinity, water = -1;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const x = col + dx, y = row + dy;
      if (x < 0 || x >= cols || y < 0 || y >= rows) continue;
      const id = ids[y * cols + x], d = Math.hypot(dx, dy);
      if (id >= 0 && d < best) { best = d; water = id; }
    }
    if (water < 0 || best >= 2.5) values[k] = original;
    else {
      const blend = Math.max(0, 1 - best / 2.5);
      const target = levels[water] + (best === 0 ? -1 : 1);
      values[k] = original * (1 - blend) + target * blend;
    }
  }
  return { terrain: { ...terrain, values }, levels };
}
