import { heightAt, regionFetch } from "./region-data";

/** WebGL2 renderer loaded only when the region route is mounted. */
export async function createRegionRenderer(host, data, onPick, onStatus) {
  const THREE = await import("three");
  const { OrbitControls } = await import("three/addons/controls/OrbitControls.js");
  const { mergeGeometries } = await import("three/addons/utils/BufferGeometryUtils.js");
  const { manifest, terrain, overview, plan, context } = data;
  const [west, south, east, north] = manifest.extent;
  const cx = (west + east) / 2, cn = (south + north) / 2;
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setClearColor(0xe4ebe2);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  host.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xe4ebe2, 45000, 115000);
  const camera = new THREE.PerspectiveCamera(42, 1, 1, 250000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.listenToKeyEvents(host);
  controls.enableDamping = true; controls.dampingFactor = .15;
  controls.maxPolarAngle = Math.PI * .48; controls.minDistance = 250; controls.maxDistance = 100000;
  controls.enablePan = true;
  scene.add(new THREE.HemisphereLight(0xffffff, 0x82968a, 2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4); sun.position.set(-10000, 25000, 15000); scene.add(sun);
  const groundMaterial = new THREE.MeshStandardMaterial({ color: 0xc9d9c6, roughness: 1, side: THREE.DoubleSide });
  const geom = new THREE.BufferGeometry(), vertices = new Float32Array(terrain.cols * terrain.rows * 3);
  for (let row = 0; row < terrain.rows; row++) for (let col = 0; col < terrain.cols; col++) {
    const i = row * terrain.cols + col, elevation = terrain.values[i];
    vertices[i * 3] = terrain.west + col * terrain.step;
    vertices[i * 3 + 1] = elevation === -32768 ? 0 : elevation;
    vertices[i * 3 + 2] = -(terrain.south + row * terrain.step);
  }
  const indices = [];
  for (let y = 0; y < terrain.rows - 1; y++) for (let x = 0; x < terrain.cols - 1; x++) {
    const i = y * terrain.cols + x;
    indices.push(i, i + 1, i + terrain.cols, i + 1, i + terrain.cols + 1, i + terrain.cols);
  }
  geom.setAttribute("position", new THREE.BufferAttribute(vertices, 3));
  geom.setIndex(indices); geom.computeVertexNormals();
  const terrainMesh = new THREE.Mesh(geom, groundMaterial); scene.add(terrainMesh);
  let coverageTexture = null, coverageMesh = null, coverageMaterial = null;
  if (data.grid) {
    const grid = data.grid, uv = new Float32Array(terrain.cols * terrain.rows * 2);
    for (let row = 0; row < terrain.rows; row++) for (let col = 0; col < terrain.cols; col++) {
      const i = row * terrain.cols + col;
      uv[i * 2] = ((terrain.west + col * terrain.step - grid.west) / grid.step + 1) / (grid.cols + 2);
      uv[i * 2 + 1] = ((terrain.south + row * terrain.step - grid.south) / grid.step + 1) / (grid.rows + 2);
    }
    geom.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    coverageTexture = new THREE.DataTexture(new Uint8Array((grid.cols + 2) * (grid.rows + 2) * 4), grid.cols + 2, grid.rows + 2, THREE.RGBAFormat);
    coverageTexture.magFilter = coverageTexture.minFilter = THREE.NearestFilter;
    coverageTexture.generateMipmaps = false; coverageTexture.colorSpace = THREE.SRGBColorSpace;
    coverageMaterial = new THREE.MeshBasicMaterial({ map: coverageTexture, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    coverageMesh = new THREE.Mesh(geom, coverageMaterial); coverageMesh.position.y = 1.5; scene.add(coverageMesh);
  }

  const material = new THREE.MeshStandardMaterial({ color: 0xe9ece2, roughness: .88 });
  const overviewGeom = new THREE.BoxGeometry(1, 1, 1);
  const instances = new THREE.InstancedMesh(overviewGeom, material, overview.buildings.length);
  const matrix = new THREE.Matrix4(), pos = new THREE.Vector3(), scale = new THREE.Vector3(), quaternion = new THREE.Quaternion();
  overview.buildings.forEach((b, i) => {
    const [, e, n, w, d, h] = b;
    pos.set(e, heightAt(terrain, e, n) + h / 2, -n); scale.set(Math.max(w, .5), Math.max(h, .5), Math.max(d, .5));
    matrix.compose(pos, quaternion, scale); instances.setMatrixAt(i, matrix);
  });
  instances.instanceMatrix.needsUpdate = true; scene.add(instances);

  const lines = new THREE.Group(); scene.add(lines);
  const roadMat = new THREE.LineBasicMaterial({ color: 0xa2aea0, transparent: true, opacity: .7 });
  const waterMat = new THREE.LineBasicMaterial({ color: 0x5c99a1, transparent: true, opacity: .9 });
  const lineVertices = { road: [], water: [] };
  for (const [type, points] of context.lines) {
    if (!Array.isArray(points) || points.length < 2) continue;
    const target = lineVertices[type === "water" ? "water" : "road"];
    for (let i = 1; i < points.length; i++) for (const [e, n] of [points[i - 1], points[i]]) {
      target.push(e, heightAt(terrain, e, n) + 2, -n);
    }
  }
  for (const [kind, positions] of Object.entries(lineVertices)) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    lines.add(new THREE.LineSegments(geometry, kind === "water" ? waterMat : roadMat));
  }
  const boundary = new THREE.Group(); scene.add(boundary);
  const boundaryMat = new THREE.LineBasicMaterial({ color: 0x336f5c });
  for (const polygon of manifest.boundary.coordinates) for (const ring of polygon) {
    boundary.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(ring.map(([e, n]) => new THREE.Vector3(e, heightAt(terrain, e, n) + 5, -n))), boundaryMat));
  }

  const sites = new THREE.Group(); scene.add(sites);
  const siteGeom = new THREE.ConeGeometry(28, 110, 5);
  const siteMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff });
  const baseColor = new THREE.Color("#b64d30"), addedColor = new THREE.Color("#416f98");
  const markerMesh = new THREE.InstancedMesh(siteGeom, siteMaterial, plan.sites.length);
  sites.add(markerMesh);
  const mastGeom = new THREE.CylinderGeometry(2, 2, 1, 5);
  const mastMesh = new THREE.InstancedMesh(mastGeom, siteMaterial, plan.sites.length);
  sites.add(mastMesh);
  let visibleSites = [];
  const sectors = new THREE.Group(); scene.add(sectors);
  const sectorMat = new THREE.LineBasicMaterial({ color: 0xbf4f30 });
  let scenario = "base", direction = "twoWay", selection = null, visibility = { buildings: true, sites: true, coverage: true, context: true };
  function updateSites() {
    visibleSites = plan.sites.filter(s => scenario === "complete" || !s.added);
    markerMesh.count = mastMesh.count = visibleSites.length;
    visibleSites.forEach((s, i) => {
      const base = heightAt(terrain, s.e, s.n);
      markerMesh.setColorAt(i, s.added ? addedColor : baseColor);
      mastMesh.setColorAt(i, s.added ? addedColor : baseColor);
      pos.set(s.e, base + s.h / 2, -s.n);
      matrix.compose(pos, quaternion, new THREE.Vector3(1, s.h, 1)); mastMesh.setMatrixAt(i, matrix);
      pos.set(s.e, base + s.h + 55, -s.n);
      matrix.compose(pos, quaternion, new THREE.Vector3(1, 1, 1)); markerMesh.setMatrixAt(i, matrix);
    });
    markerMesh.instanceMatrix.needsUpdate = mastMesh.instanceMatrix.needsUpdate = true;
    markerMesh.instanceColor.needsUpdate = mastMesh.instanceColor.needsUpdate = true;
    markerMesh.computeBoundingSphere();
    if (selection && !visibleSites.some(s => s.id === selection.id)) { selection = null; onPick(null); }
    updateSectors(); request();
  }
  function updateSectors() {
    while (sectors.children.length) { const obj = sectors.children[0]; sectors.remove(obj); obj.geometry.dispose(); }
    if (!selection || !visibility.sites) return;
    const y = heightAt(terrain, selection.e, selection.n) + selection.h;
    for (const bearing of selection.azimuths || []) {
      const a = bearing * Math.PI / 180, length = 400;
      const tip = [selection.e + Math.sin(a) * length, selection.n + Math.cos(a) * length];
      sectors.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(selection.e, y, -selection.n),
        new THREE.Vector3(tip[0], y, -tip[1]),
      ]), sectorMat));
      const arrow = [-.52, .52].map(offset => [
        tip[0] - Math.sin(a + offset) * 90,
        tip[1] - Math.cos(a + offset) * 90,
      ]);
      sectors.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(arrow[0][0], y, -arrow[0][1]), new THREE.Vector3(tip[0], y, -tip[1]),
        new THREE.Vector3(arrow[1][0], y, -arrow[1][1]),
      ]), sectorMat));
    }
  }
  const tileGroup = new THREE.Group(); scene.add(tileGroup);
  const cache = new Map(), pending = new Map(), failed = new Set();
  let disposed = false, frame = 0, tileTimer = 0, detail = false, desired = [];
  function reportLOD() {
    if (!detail) {
      onStatus(visibility.buildings ? `Общий вид: ${overview.buildings.length} упрощённых зданий; детальные контуры — при приближении.` : "Слой зданий выключен.");
      return;
    }
    let buildings = 0; for (const mesh of cache.values()) buildings += mesh.userData.buildingCount;
    onStatus(`Детальный вид: загружено ${cache.size} тайлов, ${buildings} зданий${pending.size ? " · загрузка…" : ""}. Рельеф SRTM, 80 м; высоты без увеличения.`);
  }
  function updateCoverage() {
    const grid = data.grid;
    if (!grid || !coverageTexture) return;
    const pixels = coverageTexture.image.data;
    const mask = ({ base: { DL: 1, UL: 2, twoWay: 4 }, complete: { DL: 8, UL: 16, twoWay: 32 } })[scenario][direction];
    for (let row = 0; row < grid.rows; row++) for (let col = 0; col < grid.cols; col++) {
      const code = grid.values[row * grid.cols + col], i = ((row + 1) * (grid.cols + 2) + col + 1) * 4;
      if (code === 255) continue;
      const covered = (code & mask) !== 0;
      pixels[i] = covered ? 115 : 231; pixels[i + 1] = covered ? 174 : 187; pixels[i + 2] = covered ? 134 : 128; pixels[i + 3] = 170;
    }
    coverageMesh.visible = visibility.coverage; coverageTexture.needsUpdate = true; request();
  }
  function request() {
    if (!frame && !disposed) frame = requestAnimationFrame(render);
  }
  function render() {
    frame = 0;
    if (disposed) return;
    controls.update();
    renderer.render(scene, camera);
    const compass = host.parentElement?.querySelector(".region-compass span");
    if (compass) {
      const center = controls.target.clone().project(camera);
      const n = controls.target.clone().add(new THREE.Vector3(0, 0, -1000)).project(camera);
      compass.style.transform = `rotate(${Math.atan2(n.x - center.x, n.y - center.y)}rad)`;
    }
    const scaleElement = host.parentElement?.querySelector(".region-scale");
    if (scaleElement) {
      const length = camera.position.distanceTo(controls.target) > 16000 ? 5000 : 1000;
      const a = controls.target.clone().project(camera), b = controls.target.clone().add(new THREE.Vector3(length, 0, 0)).project(camera);
      const width = Math.hypot((b.x - a.x) * host.clientWidth / 2, (b.y - a.y) * host.clientHeight / 2);
      scaleElement.querySelector("span").style.width = `${Math.max(1, width)}px`;
      scaleElement.querySelector("b").textContent = `${length / 1000} км · восток`;
    }
  }
  function disposeTile(mesh) { tileGroup.remove(mesh); mesh.geometry.dispose(); }
  function makeTile(tile) {
    const all = [];
    for (const [, h, , polygons] of tile.buildings) {
      for (const polygon of polygons) {
        const rings = polygon.map(r => {
          const pts = [];
          for (let i = 0; i + 1 < r.length; i += 2) pts.push([tile.origin[0] + r[i] * tile.scale, tile.origin[1] + r[i + 1] * tile.scale]);
          if (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
          return pts;
        }).filter(r => r.length >= 3);
        if (!rings.length) continue;
        const shape = new THREE.Shape();
        const draw = (path, ring) => { path.moveTo(...ring[0]); for (const point of ring.slice(1)) path.lineTo(...point); path.closePath(); };
        draw(shape, rings[0]);
        for (const ring of rings.slice(1)) { const hole = new THREE.Path(); draw(hole, ring); shape.holes.push(hole); }
        const g = new THREE.ExtrudeGeometry(shape, { depth: Math.max(h, .5), bevelEnabled: false, curveSegments: 1 });
        g.rotateX(-Math.PI / 2);
        const center = rings[0].reduce((a, p) => [a[0] + p[0] / rings[0].length, a[1] + p[1] / rings[0].length], [0, 0]);
        g.translate(0, heightAt(terrain, ...center), 0);
        // Normalize to non-indexed, position + normal only for reliable merging.
        if (g.index) { const n = g.toNonIndexed(); g.dispose(); all.push(n); } else all.push(g);
      }
    }
    if (!all.length) return null;
    const merged = mergeGeometries(all, false); all.forEach(g => g.dispose());
    if (!merged) return null;
    return new THREE.Mesh(merged, material);
  }
  async function loadTile(entry) {
    if (cache.has(entry.id) || pending.has(entry.id) || disposed) return;
    const abort = new AbortController(); pending.set(entry.id, abort);
    try {
      const tile = await regionFetch(`base/${entry.url}`, abort.signal);
      if (disposed || abort.signal.aborted) return;
      const mesh = makeTile(tile);
      if (mesh) { mesh.userData.buildingCount = tile.buildings.length; tileGroup.add(mesh); cache.set(entry.id, mesh); request(); }
    } catch (e) { if (e.name !== "AbortError") { failed.add(entry.id); onStatus("Не удалось загрузить часть зданий."); } }
    finally { pending.delete(entry.id); if (!disposed) { reportLOD(); pumpTiles(); } }
  }
  function pumpTiles() {
    if (!detail || disposed) return;
    for (const entry of desired) {
      if (pending.size >= 2) break;
      if (!cache.has(entry.id) && !pending.has(entry.id) && !failed.has(entry.id)) loadTile(entry);
    }
  }
  function updateTiles() {
    if (disposed) return;
    const distance = camera.position.distanceTo(controls.target);
    detail = distance < 6500 && visibility.buildings;
    instances.visible = visibility.buildings && !detail; tileGroup.visible = detail;
    if (!detail) { for (const c of pending.values()) c.abort(); reportLOD(); return; }
    const e = controls.target.x, n = -controls.target.z;
    const nearest = manifest.tiles.map(t => {
      const [x0, y0, x1, y1] = t.bounds;
      const dx = Math.max(x0 - e, 0, e - x1), dy = Math.max(y0 - n, 0, n - y1);
      return { t, distance: Math.hypot(dx, dy) };
    }).sort((a, b) => a.distance - b.distance).slice(0, 24);
    const keep = new Set(nearest.map(x => x.t.id));
    for (const [id, controller] of pending) if (!keep.has(id)) controller.abort();
    for (const [id, mesh] of cache) if (!keep.has(id)) { disposeTile(mesh); cache.delete(id); }
    desired = nearest.map(({ t }) => t);
    pumpTiles(); reportLOD();
    request();
  }
  controls.addEventListener("change", () => { request(); clearTimeout(tileTimer); tileTimer = setTimeout(updateTiles, 200); });
  const raycaster = new THREE.Raycaster(), mouse = new THREE.Vector2();
  let down;
  const pointerDown = e => { down = [e.clientX, e.clientY]; };
  const pointerUp = e => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 5 || !visibility.sites) return;
    const r = renderer.domElement.getBoundingClientRect();
    mouse.set((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1);
    raycaster.setFromCamera(mouse, camera);
    const hit = raycaster.intersectObject(markerMesh)[0];
    if (hit && hit.instanceId != null) { selection = visibleSites[hit.instanceId]; onPick(selection.id); updateSectors(); request(); }
  };
  renderer.domElement.addEventListener("pointerdown", pointerDown);
  renderer.domElement.addEventListener("pointerup", pointerUp);
  const resize = () => { const { width, height } = host.getBoundingClientRect(); if (!width || !height) return; camera.aspect = width / height; camera.updateProjectionMatrix(); renderer.setSize(width, height, false); request(); };
  const observer = new ResizeObserver(resize); observer.observe(host);
  const fit = preset => {
    // Consume pending orbit/pan inertia before setting a deterministic preset.
    // OrbitControls clears its accumulated deltas on update without damping.
    const damping = controls.enableDamping;
    controls.enableDamping = false;
    controls.update();
    controls.enableDamping = damping;
    let e = cx, n = cn, distance = Math.max(east - west, north - south) * Math.max(1.3, 1.3 / camera.aspect);
    if (preset) {
      const site = [...plan.sites].sort((a, b) => Math.hypot(a.lat - preset.lat, a.lon - preset.lon) - Math.hypot(b.lat - preset.lat, b.lon - preset.lon))[0];
      if (site) { e = site.e; n = site.n; distance = 3200; }
    }
    const h = heightAt(terrain, e, n); controls.target.set(e, h, -n);
    camera.position.set(e + distance * .55, h + distance * .68, -n + distance * .75);
    camera.lookAt(controls.target); controls.update(); updateTiles(); request();
  };
  updateSites(); updateCoverage(); resize(); fit(null);
  return {
    fit,
    selectSite(id) {
      selection = visibleSites.find(s => String(s.id) === String(id)) || null;
      onPick(selection?.id ?? null);
      if (selection) {
        const h = heightAt(terrain, selection.e, selection.n);
        const shift = new THREE.Vector3(selection.e, h, -selection.n).sub(controls.target);
        controls.target.add(shift); camera.position.add(shift);
        const offset = camera.position.clone().sub(controls.target);
        if (offset.length() > 3200) camera.position.copy(controls.target).add(offset.setLength(3200));
        updateSectors(); controls.update(); updateTiles();
      }
      request();
    },
    zoom(factor) { const v = camera.position.clone().sub(controls.target).multiplyScalar(factor); camera.position.copy(controls.target).add(v); controls.update(); updateTiles(); request(); },
    setScenario(value) { scenario = value; updateSites(); updateCoverage(); },
    setDirection(value) { direction = value; updateCoverage(); },
    setVisibility(value) { visibility = value; sites.visible = value.sites; sectors.visible = value.sites; lines.visible = value.context; updateTiles(); updateCoverage(); request(); },
    dispose() {
      disposed = true; cancelAnimationFrame(frame); clearTimeout(tileTimer); observer.disconnect();
      for (const c of pending.values()) c.abort();
      for (const mesh of cache.values()) disposeTile(mesh);
      renderer.domElement.removeEventListener("pointerdown", pointerDown); renderer.domElement.removeEventListener("pointerup", pointerUp);
      controls.dispose(); geom.dispose(); groundMaterial.dispose(); coverageTexture?.dispose(); coverageMaterial?.dispose(); overviewGeom.dispose(); material.dispose();
      siteGeom.dispose(); mastGeom.dispose(); siteMaterial.dispose(); sectorMat.dispose(); roadMat.dispose(); waterMat.dispose(); boundaryMat.dispose();
      lines.children.forEach(o => o.geometry.dispose()); boundary.children.forEach(o => o.geometry.dispose());
      sectors.children.forEach(o => o.geometry.dispose()); renderer.dispose(); renderer.domElement.remove();
    },
  };
}
