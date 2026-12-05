/** Useful local 2D plan when WebGL2 is unavailable. */
export function createRegionFallback(host, data, onPick, onStatus) {
  const { manifest, plan, overview, context, grid } = data;
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-label", "План города: выберите антенну нажатием");
  host.appendChild(canvas);
  const ctx = canvas.getContext("2d");
  let scenario = "base", direction = "twoWay", visibility = { buildings: true, sites: true, coverage: true, context: true };
  let center = [(manifest.extent[0] + manifest.extent[2]) / 2, (manifest.extent[1] + manifest.extent[3]) / 2];
  let span = Math.max(manifest.extent[2] - manifest.extent[0], manifest.extent[3] - manifest.extent[1]) * 1.15;
  let drag = null, selected = null, dpr = 1;
  const coverage = document.createElement("canvas");
  function makeCoverage() {
    if (!grid) return;
    coverage.width = grid.cols; coverage.height = grid.rows;
    const c = coverage.getContext("2d"), image = c.createImageData(grid.cols, grid.rows);
    const mask = ({ base: { DL: 1, UL: 2, twoWay: 4 }, complete: { DL: 8, UL: 16, twoWay: 32 } })[scenario][direction];
    for (let y = 0; y < grid.rows; y++) for (let x = 0; x < grid.cols; x++) {
      const code = grid.values[y * grid.cols + x], i = ((grid.rows - y - 1) * grid.cols + x) * 4;
      if (code === 255) continue;
      const covered = (code & mask) !== 0;
      image.data[i] = covered ? 115 : 231; image.data[i + 1] = covered ? 174 : 187;
      image.data[i + 2] = covered ? 134 : 128; image.data[i + 3] = 180;
    }
    c.putImageData(image, 0, 0);
  }
  function transform(e, n) {
    const w = canvas.clientWidth, h = canvas.clientHeight, scale = Math.min(w, h) / span;
    return [w / 2 + (e - center[0]) * scale, h / 2 - (n - center[1]) * scale];
  }
  function draw() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const scaleElement = host.parentElement?.querySelector(".region-scale");
    if (scaleElement) {
      const length = span > 16000 ? 5000 : 1000;
      scaleElement.querySelector("span").style.width = `${length * Math.min(w, h) / span}px`;
      scaleElement.querySelector("b").textContent = `${length / 1000} км · восток`;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#e5ede2"; ctx.fillRect(0, 0, w, h);
    if (visibility.coverage && grid) {
      const [x, y] = transform(grid.west, grid.south + grid.rows * grid.step);
      const [x2, y2] = transform(grid.west + grid.cols * grid.step, grid.south);
      ctx.imageSmoothingEnabled = false; ctx.drawImage(coverage, x, y, x2 - x, y2 - y);
    }
    const path = (points) => { ctx.beginPath(); points.forEach(([e, n], i) => { const p = transform(e, n); i ? ctx.lineTo(...p) : ctx.moveTo(...p); }); };
    ctx.strokeStyle = "#3e7963"; ctx.lineWidth = 1.4;
    for (const poly of manifest.boundary.coordinates) for (const ring of poly) { path(ring); ctx.stroke(); }
    if (visibility.context) for (const [type, points] of context.lines) {
      if (!points.length) continue;
      path(points); ctx.strokeStyle = type === "water" ? "#6d9fac" : "#b2beb1"; ctx.lineWidth = .7; ctx.stroke();
    }
    if (visibility.buildings && span < 13000) {
      ctx.fillStyle = "#8ea99a"; const scale = Math.min(w, h) / span;
      for (const [, e, n, bw, bd] of overview.buildings) {
        const [x, y] = transform(e, n);
        if (x < -5 || y < -5 || x > w + 5 || y > h + 5) continue;
        ctx.fillRect(x - bw * scale / 2, y - bd * scale / 2, Math.max(1, bw * scale), Math.max(1, bd * scale));
      }
    }
    if (visibility.sites) for (const site of plan.sites) {
      if (scenario === "base" && site.added) continue;
      const [x, y] = transform(site.e, site.n);
      if (x < 0 || y < 0 || x > w || y > h) continue;
      ctx.beginPath(); ctx.arc(x, y, site.id === selected ? 5 : 2.5, 0, Math.PI * 2);
      ctx.fillStyle = site.id === selected ? "#7f2d20" : site.added ? "#416f98" : "#bf5034"; ctx.fill();
    }
  }
  function resize() {
    const box = host.getBoundingClientRect(); dpr = Math.min(devicePixelRatio || 1, 2);
    canvas.width = box.width * dpr; canvas.height = box.height * dpr;
    canvas.style.width = `${box.width}px`; canvas.style.height = `${box.height}px`; draw();
  }
  const observer = new ResizeObserver(resize); observer.observe(host);
  const down = e => { drag = { x: e.clientX, y: e.clientY, center: [...center], moved: false }; canvas.setPointerCapture(e.pointerId); };
  const move = e => {
    if (!drag) return;
    const scale = Math.min(canvas.clientWidth, canvas.clientHeight) / span;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.hypot(dx, dy) > 5) drag.moved = true;
    center = [drag.center[0] - dx / scale, drag.center[1] + dy / scale]; draw();
  };
  const up = e => {
    if (!drag) return;
    if (!drag.moved && visibility.sites) {
      const rect = canvas.getBoundingClientRect(), x = e.clientX - rect.left, y = e.clientY - rect.top;
      let nearest = null, distance = 14;
      for (const site of plan.sites) {
        if (scenario === "base" && site.added) continue;
        const p = transform(site.e, site.n), d = Math.hypot(p[0] - x, p[1] - y);
        if (d < distance) { distance = d; nearest = site; }
      }
      if (nearest) { selected = nearest.id; onPick(nearest.id); draw(); }
    }
    drag = null;
  };
  const wheel = e => { e.preventDefault(); span = Math.max(600, Math.min(100000, span * (e.deltaY > 0 ? 1.2 : .83))); draw(); };
  const keys = e => {
    const shift = span * .1;
    if (e.key === "ArrowLeft") center[0] -= shift;
    else if (e.key === "ArrowRight") center[0] += shift;
    else if (e.key === "ArrowUp") center[1] += shift;
    else if (e.key === "ArrowDown") center[1] -= shift;
    else return;
    e.preventDefault(); draw();
  };
  host.addEventListener("keydown", keys);
  canvas.addEventListener("pointerdown", down); canvas.addEventListener("pointermove", move); canvas.addEventListener("pointerup", up);
  canvas.addEventListener("wheel", wheel, { passive: false });
  makeCoverage(); resize();
  onStatus(`2D-план: ${overview.buildings.length} упрощённых зданий; детальные 3D-контуры и рельеф недоступны.`);
  return {
    selectSite(id) {
      const site = plan.sites.find(s => String(s.id) === String(id) && (scenario === "complete" || !s.added));
      selected = site?.id ?? null; onPick(selected);
      if (site) { center = [site.e, site.n]; span = Math.min(span, 4000); }
      draw();
    },
    fit(preset) {
      if (!preset) { center = [(manifest.extent[0] + manifest.extent[2]) / 2, (manifest.extent[1] + manifest.extent[3]) / 2]; span = Math.max(manifest.extent[2] - manifest.extent[0], manifest.extent[3] - manifest.extent[1]) * 1.15; }
      else { const s = [...plan.sites].sort((a, b) => Math.hypot(a.lat - preset.lat, a.lon - preset.lon) - Math.hypot(b.lat - preset.lat, b.lon - preset.lon))[0]; if (s) { center = [s.e, s.n]; span = 4000; } }
      draw();
    },
    zoom(factor) { span = Math.max(600, Math.min(100000, span * factor)); draw(); },
    setScenario(value) { scenario = value; if (selected != null && !plan.sites.some(s => s.id === selected && (value === "complete" || !s.added))) { selected = null; onPick(null); } makeCoverage(); draw(); },
    setDirection(value) { direction = value; makeCoverage(); draw(); },
    setVisibility(value) { visibility = value; draw(); },
    dispose() { observer.disconnect(); host.removeEventListener("keydown", keys); canvas.removeEventListener("pointerdown", down); canvas.removeEventListener("pointermove", move); canvas.removeEventListener("pointerup", up); canvas.removeEventListener("wheel", wheel); canvas.remove(); },
  };
}
