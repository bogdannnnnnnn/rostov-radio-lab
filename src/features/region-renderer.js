import { heightAt, regionFetch } from "./region-data";

// Only the terrain elevation is exaggerated; building and antenna AGL remain in metres.
const RELIEF = 6;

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
  renderer.setClearColor(0xe8ece4);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  host.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xe8ece4, 80000, 150000);
  const camera = new THREE.PerspectiveCamera(42, 1, 1, 250000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.listenToKeyEvents(host);
  controls.enableDamping = true; controls.dampingFactor = .15;
  controls.maxPolarAngle = Math.PI * .48; controls.minDistance = 250; controls.maxDistance = 100000;
  controls.enablePan = true;
  scene.add(new THREE.HemisphereLight(0xeaf0df, 0x66765e, 1.25));
  const sun = new THREE.DirectionalLight(0xfff6df, 1.8); sun.position.set(-24000, 18000, 12000); scene.add(sun);
  const groundMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: THREE.DoubleSide });
  const geom = new THREE.BufferGeometry(), vertices = new Float32Array(terrain.cols * terrain.rows * 3);
  const terrainColors = new Float32Array(terrain.cols * terrain.rows * 3);
  const low = new THREE.Color("#b5c3a5"), middle = new THREE.Color("#8fa88b"), high = new THREE.Color("#66836c");
  let minimumTerrain = Infinity;
  for (let row = 0; row < terrain.rows; row++) for (let col = 0; col < terrain.cols; col++) {
    const i = row * terrain.cols + col, elevation = terrain.values[i];
    vertices[i * 3] = terrain.west + col * terrain.step;
    vertices[i * 3 + 1] = (elevation === -32768 ? 0 : elevation) * RELIEF;
    vertices[i * 3 + 2] = -(terrain.south + row * terrain.step);
    const height = elevation === -32768 ? 0 : elevation;
    minimumTerrain = Math.min(minimumTerrain, height);
    const tint = height < 45 ? low.clone().lerp(middle, THREE.MathUtils.clamp((height + 5) / 50, 0, 1))
      : middle.clone().lerp(high, THREE.MathUtils.clamp((height - 45) / 80, 0, 1));
    terrainColors.set([tint.r, tint.g, tint.b], i * 3);
  }
  const indices = [];
  for (let y = 0; y < terrain.rows - 1; y++) for (let x = 0; x < terrain.cols - 1; x++) {
    const i = y * terrain.cols + x;
    indices.push(i, i + 1, i + terrain.cols, i + 1, i + terrain.cols + 1, i + terrain.cols);
  }
  geom.setAttribute("position", new THREE.BufferAttribute(vertices, 3));
  geom.setAttribute("color", new THREE.BufferAttribute(terrainColors, 3));
  geom.setIndex(indices); geom.computeVertexNormals();
  const terrainMesh = new THREE.Mesh(geom, groundMaterial); scene.add(terrainMesh);
  // A soil-coloured underside prevents sub-pixel openings between the exact
  // vector shoreline and the finite fragment mask from exposing the sky.
  const floorGeometry = new THREE.PlaneGeometry((terrain.cols - 1) * terrain.step, (terrain.rows - 1) * terrain.step);
  floorGeometry.rotateX(-Math.PI / 2);
  const floorMaterial = new THREE.MeshBasicMaterial({ color: 0x82967b, side: THREE.DoubleSide });
  const floorMesh = new THREE.Mesh(floorGeometry, floorMaterial);
  floorMesh.position.set(terrain.west + (terrain.cols - 1) * terrain.step / 2, minimumTerrain * RELIEF - 30,
    -(terrain.south + (terrain.rows - 1) * terrain.step / 2));
  scene.add(floorMesh);
  let coverageTexture = null, coverageMesh = null, coverageMaterial = null, coverageGrid = null, waterClip = null;

  // Flat, individually estimated water surfaces use the original OSM polygon
  // rings. A mask cuts the terrain and coverage only where water is visible;
  // it is not a draped water texture or a guessed buffer around a centreline.
  let hydroMesh = null, hydroTexture = null, hydroGeometry = null, hydroMaterial = null;
  let shoreMesh = null, shoreGeometry = null, shoreMaterial = null;
  const waterEnabled = { value: true }, waterMask = { value: null }, waterPixel = { value: null };
  if (data.hydro) {
    const terrainEast = terrain.west + (terrain.cols - 1) * terrain.step;
    const terrainNorth = terrain.south + (terrain.rows - 1) * terrain.step;
    const width = 4096, height = Math.round(width * (terrainNorth - terrain.south) / (terrainEast - terrain.west));
    const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext("2d"); ctx.fillStyle = "#ffffff";
    for (const polygon of data.hydro.polygons) {
      ctx.beginPath();
      for (const ring of polygon) {
        ring.forEach(([e, n], i) => {
          const x = (e - terrain.west) / (terrainEast - terrain.west) * width;
          const y = (terrainNorth - n) / (terrainNorth - terrain.south) * height;
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        });
        ctx.closePath();
      }
      ctx.fill("evenodd");
    }
    hydroTexture = new THREE.CanvasTexture(canvas);
    hydroTexture.minFilter = THREE.LinearFilter; hydroTexture.magFilter = THREE.LinearFilter;
    hydroTexture.generateMipmaps = false;
    waterMask.value = hydroTexture;
    waterPixel.value = new THREE.Vector2(1 / width, 1 / height);
    const uv = new Float32Array(terrain.cols * terrain.rows * 2);
    for (let row = 0; row < terrain.rows; row++) for (let col = 0; col < terrain.cols; col++) {
      const i = row * terrain.cols + col;
      uv[i * 2] = col / (terrain.cols - 1);
      uv[i * 2 + 1] = row / (terrain.rows - 1);
    }
    geom.setAttribute("waterUv", new THREE.BufferAttribute(uv, 2));
    const cutWater = shader => {
      shader.uniforms.waterMask = waterMask;
      shader.uniforms.waterEnabled = waterEnabled;
      shader.uniforms.waterPixel = waterPixel;
      shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nattribute vec2 waterUv;\nvarying vec2 vWaterUv;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvWaterUv = waterUv;");
      shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nuniform sampler2D waterMask;\nuniform bool waterEnabled;\nuniform vec2 waterPixel;\nvarying vec2 vWaterUv;")
        .replace("#include <clipping_planes_fragment>", "#include <clipping_planes_fragment>\nfloat wet = texture2D(waterMask, vWaterUv).a;\nwet = min(wet, texture2D(waterMask, vWaterUv + vec2(waterPixel.x, 0.0)).a);\nwet = min(wet, texture2D(waterMask, vWaterUv - vec2(waterPixel.x, 0.0)).a);\nwet = min(wet, texture2D(waterMask, vWaterUv + vec2(0.0, waterPixel.y)).a);\nwet = min(wet, texture2D(waterMask, vWaterUv - vec2(0.0, waterPixel.y)).a);\nif (waterEnabled && wet > 0.5) discard;");
    };
    waterClip = cutWater;
    groundMaterial.onBeforeCompile = cutWater;
    const pieces = [], shore = [];
    data.hydro.polygons.forEach((polygon, index) => {
      if (!polygon[0] || polygon[0].length < 3) return;
      const shape = new THREE.Shape();
      const draw = (path, ring) => { path.moveTo(...ring[0]); for (const point of ring.slice(1)) path.lineTo(...point); path.closePath(); };
      draw(shape, polygon[0]);
      for (const ring of polygon.slice(1)) {
        if (ring.length < 3) continue;
        const hole = new THREE.Path(); draw(hole, ring); shape.holes.push(hole);
      }
      const level = data.waterLevels[index] * RELIEF;
      const surface = new THREE.ShapeGeometry(shape);
      surface.rotateX(-Math.PI / 2); surface.translate(0, level, 0); pieces.push(surface);
      for (const ring of polygon) for (let i = 0; i + 1 < ring.length; i++) {
        const a = ring[i], b = ring[i + 1];
        const topA = heightAt(terrain, ...a) * RELIEF;
        const topB = heightAt(terrain, ...b) * RELIEF;
        shore.push(a[0], level, -a[1], b[0], level, -b[1], a[0], topA, -a[1],
          b[0], level, -b[1], b[0], topB, -b[1], a[0], topA, -a[1]);
        // A narrow land-coloured bank bridges the finite raster-mask edge to
        // the exact vector shore; the water polygon itself is never enlarged.
        const dx = b[0] - a[0], dn = b[1] - a[1], length = Math.hypot(dx, dn);
        if (length > 0) for (const side of [-1, 1]) {
          const oe = -dn / length * 9 * side, on = dx / length * 9 * side;
          const aa = [a[0] + oe, a[1] + on], bb = [b[0] + oe, b[1] + on];
          const aah = heightAt(terrain, ...aa) * RELIEF + .5;
          const bbh = heightAt(terrain, ...bb) * RELIEF + .5;
          shore.push(a[0], topA + .5, -a[1], b[0], topB + .5, -b[1], aa[0], aah, -aa[1],
            b[0], topB + .5, -b[1], bb[0], bbh, -bb[1], aa[0], aah, -aa[1]);
        }
      }
    });
    hydroGeometry = mergeGeometries(pieces, false); pieces.forEach(piece => piece.dispose());
    hydroMaterial = new THREE.MeshBasicMaterial({ color: 0x618f9c, side: THREE.DoubleSide });
    hydroMesh = new THREE.Mesh(hydroGeometry, hydroMaterial); scene.add(hydroMesh);
    shoreGeometry = new THREE.BufferGeometry();
    shoreGeometry.setAttribute("position", new THREE.Float32BufferAttribute(shore, 3));
    shoreGeometry.computeVertexNormals();
    shoreMaterial = new THREE.MeshStandardMaterial({ color: 0xa2b19a, roughness: 1, side: THREE.DoubleSide });
    shoreMesh = new THREE.Mesh(shoreGeometry, shoreMaterial); scene.add(shoreMesh);
  }

  const material = new THREE.MeshStandardMaterial({ color: 0xe4dfcd, roughness: .95 });
  const overviewGeom = new THREE.BoxGeometry(1, 1, 1);
  const instances = new THREE.InstancedMesh(overviewGeom, material, overview.buildings.length);
  const matrix = new THREE.Matrix4(), pos = new THREE.Vector3(), scale = new THREE.Vector3(), quaternion = new THREE.Quaternion();
  overview.buildings.forEach((b, i) => {
    const [, e, n, w, d, h] = b;
    pos.set(e, heightAt(terrain, e, n) * RELIEF + h / 2, -n); scale.set(Math.max(w, .5), Math.max(h, .5), Math.max(d, .5));
    matrix.compose(pos, quaternion, scale); instances.setMatrixAt(i, matrix);
  });
  instances.instanceMatrix.needsUpdate = true; scene.add(instances);
  const landmarkBuildings = overview.buildings.filter(b => b[3] * b[4] >= 10000);
  const landmarks = new THREE.InstancedMesh(overviewGeom, material, landmarkBuildings.length);
  landmarkBuildings.forEach(([, e, n, w, d, h], i) => {
    pos.set(e, heightAt(terrain, e, n) * RELIEF + h / 2, -n); scale.set(Math.max(w, .5), Math.max(h, .5), Math.max(d, .5));
    matrix.compose(pos, quaternion, scale); landmarks.setMatrixAt(i, matrix);
  });
  landmarks.instanceMatrix.needsUpdate = true; scene.add(landmarks);

  const lines = new THREE.Group(); scene.add(lines);
  const roadMat = new THREE.LineBasicMaterial({ color: 0x8c9383, transparent: true, opacity: .46, depthWrite: false });
  const waterMat = new THREE.LineBasicMaterial({ color: 0x568696, transparent: true, opacity: .8, depthWrite: false });
  const lineVertices = { road: [], water: [], majorWater: [] };
  for (const [type, points, name] of context.lines) {
    if (!Array.isArray(points) || points.length < 2) continue;
    const target = lineVertices[type === "water" ? (name === "Дон" ? "majorWater" : "water") : "road"];
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      const count = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (terrain.step / 2)));
      for (let k = 0; k < count; k++) for (const t of [k / count, (k + 1) / count]) {
        const e = a[0] + (b[0] - a[0]) * t, n = a[1] + (b[1] - a[1]) * t;
        target.push(e, heightAt(terrain, e, n) * RELIEF + 4, -n);
      }
    }
  }
  for (const [kind, positions] of Object.entries(lineVertices)) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    const line = new THREE.LineSegments(geometry, kind === "road" ? roadMat : waterMat);
    line.name = kind; lines.add(line);
  }
  const boundary = new THREE.Group(); scene.add(boundary);
  const boundaryMat = new THREE.LineBasicMaterial({ color: 0x336f5c });
  for (const polygon of manifest.boundary.coordinates) for (const ring of polygon) {
    boundary.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(ring.map(([e, n]) => new THREE.Vector3(e, heightAt(terrain, e, n) * RELIEF + 5, -n))), boundaryMat));
  }

  const sites = new THREE.Group(); scene.add(sites);
  const siteGeom = new THREE.ConeGeometry(15, 48, 5);
  const siteMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff });
  const baseColor = new THREE.Color("#9b4a36"), addedColor = new THREE.Color("#406789");
  const markerMesh = new THREE.InstancedMesh(siteGeom, siteMaterial, plan.sites.length);
  sites.add(markerMesh);
  const mastGeom = new THREE.CylinderGeometry(2, 2, 1, 5);
  const mastMesh = new THREE.InstancedMesh(mastGeom, siteMaterial, plan.sites.length);
  sites.add(mastMesh);
  // Screen-sized symbols retain all actual new demand positions at city scale.
  // They are UI markers, not modelled antenna structures.
  const markerCanvas = document.createElement("canvas");
  markerCanvas.width = markerCanvas.height = 32;
  const markerContext = markerCanvas.getContext("2d");
  markerContext.beginPath(); markerContext.arc(16, 16, 12, 0, Math.PI * 2);
  markerContext.fillStyle = "#306c90"; markerContext.fill();
  markerContext.lineWidth = 3; markerContext.strokeStyle = "#f5f7ee"; markerContext.stroke();
  const symbolTexture = new THREE.CanvasTexture(markerCanvas);
  const symbolGeometry = new THREE.BufferGeometry();
  symbolGeometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(plan.sites.length * 3), 3));
  const symbolMaterial = new THREE.PointsMaterial({ size: 9, sizeAttenuation: false, map: symbolTexture, transparent: true, depthTest: false, depthWrite: false });
  const newSymbols = new THREE.Points(symbolGeometry, symbolMaterial);
  newSymbols.frustumCulled = false; newSymbols.renderOrder = 20; sites.add(newSymbols);
  let visibleSites = [];
  const sectors = new THREE.Group(); scene.add(sectors);
  const sectorMat = new THREE.LineBasicMaterial({ color: 0xbf4f30 });
  let scenario = "base", direction = "twoWay", onlyNew = false, selection = null, farView = false, visibility = { buildings: true, sites: true, coverage: true, context: true };
  function updateSites() {
    const candidates = plan.sites.filter(s => (scenario !== "base" || !s.added) && (!onlyNew || s.added));
    if (selection && !candidates.some(s => s.id === selection.id)) { selection = null; onPick(null); }
    if (farView) {
      const cells = new Set();
      visibleSites = candidates.filter(s => {
        if (s.added && (onlyNew || plan.kind === "demand")) return true;
        const key = `${Math.floor(s.e / 2500)}:${Math.floor(s.n / 2500)}:${s.added ? 1 : 0}`;
        if (cells.has(key)) return s.id === selection?.id;
        cells.add(key); return true;
      });
    } else visibleSites = candidates;
    markerMesh.count = mastMesh.count = visibleSites.length;
    visibleSites.forEach((s, i) => {
      const base = heightAt(terrain, s.e, s.n) * RELIEF;
      markerMesh.setColorAt(i, s.added ? addedColor : baseColor);
      mastMesh.setColorAt(i, s.added ? addedColor : baseColor);
      pos.set(s.e, base + s.h / 2, -s.n);
      matrix.compose(pos, quaternion, new THREE.Vector3(1, s.h, 1)); mastMesh.setMatrixAt(i, matrix);
      const markerScale = farView ? 1.8 : 1;
      pos.set(s.e, base + s.h + 24 * markerScale, -s.n);
      matrix.compose(pos, quaternion, new THREE.Vector3(markerScale, markerScale, markerScale)); markerMesh.setMatrixAt(i, matrix);
    });
    markerMesh.instanceMatrix.needsUpdate = mastMesh.instanceMatrix.needsUpdate = true;
    if (markerMesh.instanceColor) markerMesh.instanceColor.needsUpdate = true;
    if (mastMesh.instanceColor) mastMesh.instanceColor.needsUpdate = true;
    markerMesh.computeBoundingSphere();
    const newSites = visibleSites.filter(s => s.added && plan.kind === "demand");
    const positions = symbolGeometry.getAttribute("position");
    newSites.forEach((s, i) => positions.setXYZ(i, s.e, heightAt(terrain, s.e, s.n) * RELIEF + s.h, -s.n));
    positions.needsUpdate = true;
    symbolGeometry.setDrawRange(0, newSites.length);
    newSymbols.visible = farView && visibility.sites && plan.kind === "demand" && scenario !== "base";
    updateSectors(); request();
  }
  function updateSectors() {
    while (sectors.children.length) { const obj = sectors.children[0]; sectors.remove(obj); obj.geometry.dispose(); }
    if (!selection || !visibility.sites) return;
    const surface = (e, n) => new THREE.Vector3(e, heightAt(terrain, e, n) * RELIEF + 8, -n);
    for (const bearing of selection.azimuths || []) {
      const a = bearing * Math.PI / 180, length = 200;
      const tip = [selection.e + Math.sin(a) * length, selection.n + Math.cos(a) * length];
      const shaft = Array.from({ length: 11 }, (_, i) =>
        surface(selection.e + (tip[0] - selection.e) * i / 10, selection.n + (tip[1] - selection.n) * i / 10));
      sectors.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(shaft), sectorMat));
      const arrow = [-.52, .52].map(offset => [
        tip[0] - Math.sin(a + offset) * 45,
        tip[1] - Math.cos(a + offset) * 45,
      ]);
      sectors.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([
        surface(...arrow[0]), surface(...tip), surface(...arrow[1]),
      ]), sectorMat));
    }
  }
  const tileGroup = new THREE.Group(); scene.add(tileGroup);
  const cache = new Map(), pending = new Map(), failed = new Set();
  let disposed = false, frame = 0, tileTimer = 0, detail = false, desired = [];
  function reportLOD() {
    if (!detail) {
      onStatus(visibility.buildings ? `Общий вид: ${farView ? landmarks.count : overview.buildings.length} крупных упрощённых зданий; ${onlyNew ? "показаны только новые площадки." : "контуры и все антенны — при приближении."}` : "Слой зданий выключен.");
      return;
    }
    let buildings = 0; for (const mesh of cache.values()) buildings += mesh.userData.buildingCount;
    onStatus(`Детальный вид: загружено ${cache.size} тайлов, ${buildings} зданий${pending.size ? " · загрузка…" : ""}. Рельеф SRTM ×6; высоты зданий и антенн не увеличены.`);
  }
  function updateCoverage() {
    const grid = coverageGrid;
    if (!grid || !coverageTexture) return;
    const pixels = coverageTexture.image.data;
    const mask = (scenario === "base" ? { DL: 1, UL: 2, twoWay: 4 } : { DL: 8, UL: 16, twoWay: 32 })[direction];
    for (let row = 0; row < grid.rows; row++) for (let col = 0; col < grid.cols; col++) {
      const code = grid.values[row * grid.cols + col], i = ((row + 1) * (grid.cols + 2) + col + 1) * 4;
      if (code === 255) continue;
      const covered = (code & mask) !== 0;
      pixels[i] = covered ? 83 : 188; pixels[i + 1] = covered ? 137 : 112; pixels[i + 2] = covered ? 114 : 83; pixels[i + 3] = 105;
    }
    coverageMesh.visible = visibility.coverage; coverageTexture.needsUpdate = true; request();
  }
  function setGrid(grid) {
    if (coverageMesh) scene.remove(coverageMesh);
    coverageTexture?.dispose(); coverageMaterial?.dispose();
    coverageTexture = coverageMesh = coverageMaterial = null; coverageGrid = grid;
    if (!grid) { request(); return; }
    const uv = new Float32Array(terrain.cols * terrain.rows * 2);
    for (let row = 0; row < terrain.rows; row++) for (let col = 0; col < terrain.cols; col++) {
      const i = row * terrain.cols + col;
      uv[i * 2] = ((terrain.west + col * terrain.step - grid.west) / grid.step + 1) / (grid.cols + 2);
      uv[i * 2 + 1] = ((terrain.south + row * terrain.step - grid.south) / grid.step + 1) / (grid.rows + 2);
    }
    geom.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    coverageTexture = new THREE.DataTexture(new Uint8Array((grid.cols + 2) * (grid.rows + 2) * 4), grid.cols + 2, grid.rows + 2, THREE.RGBAFormat);
    coverageTexture.magFilter = THREE.NearestFilter; coverageTexture.minFilter = THREE.LinearMipmapLinearFilter;
    coverageTexture.generateMipmaps = true; coverageTexture.colorSpace = THREE.SRGBColorSpace;
    coverageMaterial = new THREE.MeshStandardMaterial({ map: coverageTexture, transparent: true, depthWrite: false, roughness: 1, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    if (waterClip) coverageMaterial.onBeforeCompile = waterClip;
    coverageMesh = new THREE.Mesh(geom, coverageMaterial); coverageMesh.position.y = 1; scene.add(coverageMesh);
    updateCoverage();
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
        const positions = g.getAttribute("position");
        for (let i = 0; i < positions.count; i++) {
          positions.setY(i, positions.getY(i) + heightAt(terrain, positions.getX(i), -positions.getZ(i)) * RELIEF);
        }
        positions.needsUpdate = true;
        g.computeVertexNormals();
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
    const far = distance > 17000;
    if (far !== farView) { farView = far; updateSites(); }
    detail = distance < 6500 && visibility.buildings;
    instances.visible = visibility.buildings && !detail && !farView;
    landmarks.visible = visibility.buildings && !detail && farView;
    tileGroup.visible = detail;
    // When mapped water areas exist, centreline strokes would float on the
    // conditioned terrain and read as false ripples across the flat surface.
    for (const line of lines.children) line.visible = farView
      ? line.name === "majorWater" && !hydroMesh
      : line.name === "road" || !hydroMesh;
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
    if (newSymbols.visible) {
      let closest = null, min = 10;
      for (const site of visibleSites) if (site.added) {
        const point = new THREE.Vector3(site.e, heightAt(terrain, site.e, site.n) * RELIEF + site.h, -site.n).project(camera);
        const x = r.left + (point.x + 1) * r.width / 2, y = r.top + (1 - point.y) * r.height / 2;
        const distance = Math.hypot(e.clientX - x, e.clientY - y);
        if (distance < min && point.z >= -1 && point.z <= 1) { closest = site; min = distance; }
      }
      if (closest) { selection = closest; onPick(selection.id); updateSectors(); request(); return; }
    }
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
    const h = heightAt(terrain, e, n) * RELIEF; controls.target.set(e, h, -n);
    camera.position.set(e + distance * .55, h + distance * .68, -n + distance * .75);
    camera.lookAt(controls.target); controls.update(); updateTiles(); request();
  };
  updateSites(); setGrid(data.grid); resize(); fit(null);
  return {
    fit,
    selectSite(id) {
      selection = plan.sites.find(s => String(s.id) === String(id) && (scenario !== "base" || !s.added) && (!onlyNew || s.added)) || null;
      onPick(selection?.id ?? null);
      if (selection) {
        const h = heightAt(terrain, selection.e, selection.n) * RELIEF;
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
    setGrid,
    setOnlyNew(value) { onlyNew = value; updateSites(); reportLOD(); },
    setDirection(value) { direction = value; updateCoverage(); },
    setVisibility(value) { visibility = value; sites.visible = value.sites; sectors.visible = value.sites; lines.visible = value.context; waterEnabled.value = value.context; if (hydroMesh) hydroMesh.visible = value.context; if (shoreMesh) shoreMesh.visible = value.context; updateSites(); updateTiles(); updateCoverage(); request(); },
    dispose() {
      disposed = true; cancelAnimationFrame(frame); clearTimeout(tileTimer); observer.disconnect();
      for (const c of pending.values()) c.abort();
      for (const mesh of cache.values()) disposeTile(mesh);
      renderer.domElement.removeEventListener("pointerdown", pointerDown); renderer.domElement.removeEventListener("pointerup", pointerUp);
      controls.dispose(); geom.dispose(); groundMaterial.dispose(); floorGeometry.dispose(); floorMaterial.dispose(); coverageTexture?.dispose(); coverageMaterial?.dispose(); hydroGeometry?.dispose(); hydroTexture?.dispose(); hydroMaterial?.dispose(); shoreGeometry?.dispose(); shoreMaterial?.dispose(); overviewGeom.dispose(); material.dispose();
      siteGeom.dispose(); mastGeom.dispose(); siteMaterial.dispose(); symbolGeometry.dispose(); symbolMaterial.dispose(); symbolTexture.dispose(); sectorMat.dispose(); roadMat.dispose(); waterMat.dispose(); boundaryMat.dispose();
      lines.children.forEach(o => o.geometry.dispose()); boundary.children.forEach(o => o.geometry.dispose());
      sectors.children.forEach(o => o.geometry.dispose()); renderer.dispose(); renderer.domElement.remove();
    },
  };
}
