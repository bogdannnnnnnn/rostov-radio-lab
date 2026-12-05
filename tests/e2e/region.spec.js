import { expect, test as base } from '@playwright/test';

const ROOT = '/rostov-radio-lab/';
const DATA = `${ROOT}data/region/`;
const TILES = `${DATA}base/tiles/`;
const REPAIRED_SITE_ID = 'region-0170';
const pathOf = entry => new URL(entry.url()).pathname;
const test = base.extend({
  disableWebGL: [false, { option: true }],
  page: async ({ playwright, browserName, launchOptions, baseURL, disableWebGL }, use) => {
    // Launch a real Chromium in each capability mode, without touching shared project options.
    const flags = disableWebGL
      ? ['--disable-webgl']
      : ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
    const browser = await playwright[browserName].launch({
      ...launchOptions,
      // Use full headless Chromium's compositor for WebGL screenshots, not headless shell.
      ...(!disableWebGL && !launchOptions.executablePath && !launchOptions.channel ? { channel: 'chromium' } : {}),
      args: [...(launchOptions.args ?? []), ...flags],
    });
    try {
      await use(await browser.newPage(disableWebGL
        ? { baseURL, viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true }
        : { baseURL, viewport: { width: 1280, height: 900 } }));
    } finally {
      await browser.close();
    }
  },
  traffic: async ({ page, baseURL }, use) => {
    const origin = new URL(baseURL).origin;
    const paths = new Set();
    const errors = new Set();
    page.on('request', request => {
      const url = new URL(request.url());
      if (!/^https?:$/.test(url.protocol)) return;
      if (url.origin !== origin) errors.add(`External request: ${url.href}`);
      else paths.add(url.pathname);
    });
    page.on('response', response => {
      if (response.status() >= 400) errors.add(`${response.status()}: ${response.url()}`);
    });
    page.on('pageerror', error => errors.add(error.message));
    page.on('console', message => {
      if (message.type() === 'error') errors.add(`${message.text()} (${message.location().url})`);
    });
    await use(paths);
    expect([...errors], 'No renderer errors, missing assets or remote map requests').toEqual([]);
  },
});

const expectNoOverflow = page => expect.poll(() => page.evaluate(() => (
  document.documentElement.scrollWidth - document.documentElement.clientWidth
))).toBeLessThanOrEqual(1);

async function enterRegion(page, traffic, mobile = false) {
  await page.goto(ROOT);
  const cta = page.getByRole('main').getByRole('link', { name: /3D-карта города/i }).first();
  await expect(cta).toBeVisible();
  if (mobile) await expectNoOverflow(page);
  expect([...traffic].filter(path => path.startsWith(DATA))).toEqual([]);
  expect([...traffic].filter(path => /\/assets\/(?:Region3D-|region-(?:renderer|fallback)-|three\.)/.test(path))).toEqual([]);
  await cta.click();
  await expect(page).toHaveURL(/\/rostov-radio-lab\/#\/region$/);
  return page.getByRole('region', { name: 'Интерактивная модель города' });
}

async function enterExperiment(page, traffic, mobile = false) {
  const demandResponse = page.waitForResponse(r => pathOf(r) === `${DATA}demand/plan.json`);
  const radioResponse = page.waitForResponse(r => pathOf(r) === `${DATA}demand/coverage.json`);
  const bitmapResponse = page.waitForResponse(r => pathOf(r) === `${DATA}demand/coverage.bin`);
  const view = await enterRegion(page, traffic, mobile);
  const demand = await (await demandResponse).json();
  const radio = await (await radioResponse).json();
  expect((await bitmapResponse).ok()).toBe(true);
  const panel = page.locator('.region-panel');
  const canvas = view.locator('canvas');
  await expect(canvas).toBeVisible({ timeout: 20_000 });
  await expect(view.locator('.region-loading')).toHaveCount(0);
  const scenarios = panel.locator('.region-stat strong');
  const now = panel.getByRole('button', { name: 'Сейчас', exact: true });
  const forecast = panel.getByRole('button', { name: 'Через 5 лет' });
  const finder = panel.getByRole('combobox', { name: 'Найти точку' });
  const coverage = panel.getByRole('checkbox', { name: 'Расчёт покрытия' });
  const direction = panel.getByRole('combobox', { name: 'Показатель покрытия' });
  const coverageStats = panel.getByText(/не прошли.*точек сетки 20 м/);
  const additions = finder.locator('option[value^="demand-"]');
  const number = value => value.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
  const checkRadio = async (phase, link) => {
    const { rasterCovered, rasterUncovered } = radio.scenarios[phase][link];
    const total = (rasterCovered + rasterUncovered).toLocaleString('ru-RU');
    await expect(coverageStats).toContainText(`не прошли ${rasterUncovered.toLocaleString('ru-RU')} из ${total} точек сетки 20 м`);
  };
  const checkFlow = async scenarios => {
    for (const [dir, label] of [['DL', 'Вниз'], ['UL', 'Вверх']]) {
      const { offeredMbps, servedMbps, unservedMbps } = scenarios[dir];
      const row = panel.locator('.region-demand-table > div').filter({ has: page.getByText(label, { exact: true }) });
      await expect(row.locator('span')).toHaveText([offeredMbps, servedMbps, unservedMbps].map(number));
    }
  };
  await expect(now).toHaveAttribute('aria-pressed', 'true');
  await expect(scenarios).toHaveText('525');
  await expect(additions).toHaveCount(0);
  await checkFlow(demand.scenarios.base);
  expect(radio.kind).toBe('demand-coverage');
  await expect(coverage).toBeChecked();
  await expect(direction).toHaveValue('twoWay');
  await checkRadio('base', 'twoWay');
  const sameSite = await canvasPixels(page, canvas);
  await direction.selectOption('DL');
  await checkRadio('base', 'DL');
  await expect.poll(async () => changedPixels(sameSite, await canvasPixels(page, canvas)), {
    message: 'Directional B20 selection changes rendered colors in the primary map',
  }).toBeGreaterThan(100);
  await direction.selectOption('UL');
  await checkRadio('base', 'UL');
  await direction.selectOption('twoWay');
  await checkRadio('base', 'twoWay');
  await forecast.click();
  await expect(forecast).toHaveAttribute('aria-pressed', 'true');
  await expect(scenarios).toHaveText('563');
  await expect(panel.getByText(/Новых площадок:\s*38/)).toBeVisible();
  await checkFlow(demand.scenarios.forecast);
  const onlyNew = panel.getByRole('checkbox', { name: 'Только новые площадки' });
  const antennas = panel.getByRole('checkbox', { name: 'Антенны' });
  await antennas.uncheck();
  await checkRadio('forecast', 'twoWay');
  const unfilteredRaster = await canvasPixels(page, canvas);
  await onlyNew.check();
  await expect(finder.locator('option[value]:not([value=""])')).toHaveCount(38);
  await expect(additions).toHaveCount(38);
  // The filter turns markers back on; hide them again to compare just the map and radio layer.
  await antennas.uncheck();
  await expect.poll(async () => changedPixels(unfilteredRaster, await canvasPixels(page, canvas)), {
    message: 'Filtering antenna markers must not change the five-year B20 raster underneath',
  }).toBe(0);
  await antennas.check();
  await checkRadio('forecast', 'twoWay');
  await expect(coverage).toBeChecked();
  const withCoverage = await canvasPixels(page, canvas);
  await coverage.uncheck();
  let noCoverage;
  await expect.poll(async () => {
    noCoverage = await canvasPixels(page, canvas);
    return changedPixels(withCoverage, noCoverage);
  }, { message: 'The primary five-year raster is visible even with only new antennas filtered in' }).toBeGreaterThan(180);
  await coverage.check();
  await expect.poll(async () => changedPixels(noCoverage, await canvasPixels(page, canvas)), {
    message: 'Re-enabling coverage restores rendered primary-plan colors',
  }).toBeGreaterThan(180);
  await checkRadio('forecast', 'twoWay');
  const site = demand.sites.find(s => s.id === 'demand-0526');
  expect(site?.added).toBe(true);
  const wholeCity = await canvasPixels(page, canvas);
  await finder.selectOption(site.id);
  const inspector = panel.locator('.region-site');
  await assertStationInspector(inspector, site);
  const reading = label => inspector.locator('dl > div').filter({ has: page.getByText(label, { exact: true }) }).locator('dd');
  await expect(reading('Ячейка спроса')).toContainText(String(site.cellId));
  await expect(reading('Слои сейчас / через 5 лет')).toHaveText(`— / ${site.layersForecast}`);
  await expect(reading('Спрос в ячейке вниз')).toHaveText(`${site.cellDlMbps.map(number).join(' → ')} Мбит/с`);
  await expect(reading('Спрос в ячейке вверх')).toHaveText(`${site.cellUlMbps.map(number).join(' → ')} Мбит/с`);
  await expect.poll(async () => changedPixels(wholeCity, await canvasPixels(page, canvas)), {
    message: 'Selecting a forecast site brings its real surroundings into view',
  }).toBeGreaterThan(120);
  if (mobile) await expectNoOverflow(page);
  // Return the demand camera to overview before measuring the experiment's own tile loading.
  await view.getByRole('button', { name: 'Весь город', exact: true }).click();
  if (!mobile) await expect(view.getByRole('status')).toContainText(/общий вид/i);
  expect([...traffic].filter(path => [`${DATA}coverage/plan.json`, `${DATA}coverage/grid.bin`].includes(path))).toEqual([]);
  const experimentTraffic = new Set();
  page.on('request', request => experimentTraffic.add(pathOf(request)));
  await panel.getByRole('button', { name: /Опыт: сплошное покрытие B20/ }).click();
  await expect(panel.getByRole('button', { name: 'Исходный', exact: true })).toHaveAttribute('aria-pressed', 'true');
  return { view, experimentTraffic };
}

async function canvasPixels(page, canvas, sampleSize = 84) {
  // Capture the composited framebuffer: reading a non-preserved GL buffer between
  // animation frames can return a blank image even when a scene was rendered.
  const png = await canvas.screenshot({ scale: 'css' });
  return page.evaluate(async ({ bytes, sampleSize }) => {
    const bitmap = await createImageBitmap(new Blob([
      Uint8Array.from(atob(bytes), c => c.charCodeAt(0)),
    ], { type: 'image/png' }));
    const width = Math.min(bitmap.width, sampleSize), height = Math.round(bitmap.height * width / bitmap.width);
    const scratch = new OffscreenCanvas(width, height);
    const ctx = scratch.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    return { width, height, rgba: new Uint8Array(ctx.getImageData(0, 0, width, height).data.buffer) };
  }, { bytes: png.toString('base64'), sampleSize });
}

function changedPixels(first, second, threshold = 18) {
  expect([second.width, second.height]).toEqual([first.width, first.height]);
  let count = 0;
  // Keep the compass, map controls, and status text out of render comparisons.
  const left = Math.ceil(first.width * 0.12), top = Math.ceil(first.height * 0.16);
  for (let y = top; y < first.height - top; y++) {
    for (let x = left; x < first.width - left; x++) {
      const i = (y * first.width + x) * 4;
      if (pixelDifference(first, second, i) > threshold) count++;
    }
  }
  return count;
}

function pixelDifference(first, second, i) {
  return Math.abs(first.rgba[i] - second.rgba[i])
    + Math.abs(first.rgba[i + 1] - second.rgba[i + 1])
    + Math.abs(first.rgba[i + 2] - second.rgba[i + 2]);
}

function centerTones({ rgba, width, height }) {
  const tones = [new Set(), new Set(), new Set()];
  for (let y = Math.ceil(height * .2); y < height * .8; y++) {
    for (let x = Math.ceil(width * .2); x < width * .8; x++) {
      const i = (y * width + x) * 4;
      tones.forEach((channel, c) => channel.add(rgba[i + c]));
    }
  }
  return Math.max(...tones.map(channel => channel.size));
}

function variedReliefPatches({ rgba, width, height }) {
  // Test area shading, not thin boundary lines, screen overlays or a single horizon edge.
  const patches = Array.from({ length: 9 }, () => []);
  for (let y = Math.ceil(height * .2); y < height * .8; y++) {
    for (let x = Math.ceil(width * .2); x < width * .8; x++) {
      const i = (y * width + x) * 4;
      const row = Math.min(2, Math.floor((y / height - .2) * 5));
      const col = Math.min(2, Math.floor((x / width - .2) * 5));
      patches[row * 3 + col].push(.2126 * rgba[i] + .7152 * rgba[i + 1] + .0722 * rgba[i + 2]);
    }
  }
  return patches.filter(tones => {
    tones.sort((a, b) => a - b);
    return tones[Math.floor(tones.length * .9)] - tones[Math.floor(tones.length * .1)] >= 4;
  }).length;
}

async function orbitPath(canvas) {
  // An element screenshot may scroll the page. Put the map in view explicitly,
  // then derive viewport coordinates from the canvas that will receive input.
  await canvas.scrollIntoViewIfNeeded();
  const snapshot = () => canvas.evaluate(el => {
    const r = el.getBoundingClientRect();
    const left = Math.max(0, r.left), top = Math.max(0, r.top);
    const width = Math.min(innerWidth, r.right) - left;
    const height = Math.min(innerHeight, r.bottom) - top;
    const points = [0, 1, 2, 3].map(step => ({
      x: Math.round(left + width * (.37 + step * .06)),
      y: Math.round(top + height * (.43 + step * .025)),
    }));
    return {
      rect: [r.x, r.y, r.width, r.height],
      scroll: [scrollX, scrollY],
      visible: [left, top, width, height],
      points,
      hits: points.map(({ x, y }) => {
        const hit = document.elementFromPoint(x, y);
        return hit === el ? 'canvas' : (hit?.tagName ?? 'outside viewport');
      }),
    };
  });
  let settled;
  await expect.poll(async () => {
    const previous = await snapshot();
    await canvas.page().evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
    settled = await snapshot();
    return {
      stable: JSON.stringify([previous.rect, previous.scroll]) === JSON.stringify([settled.rect, settled.scroll]),
      usable: settled.visible[2] >= 400 && settled.visible[3] >= 300,
      hits: settled.hits,
    };
  }, { message: 'A stable, visible canvas interior accepts every point of the orbit gesture' }).toEqual({
    stable: true,
    usable: true,
    hits: ['canvas', 'canvas', 'canvas', 'canvas'],
  });
  return settled;
}

function antennaPixelCandidates(off, on) {
  // Only antenna-layer changes can nominate clicks. Use the center of each
  // contiguous footprint, snapped to an actual changed pixel (including hollow markers).
  expect([on.width, on.height]).toEqual([off.width, off.height]);
  const { width, height } = on;
  const pixels = new Uint8Array(width * height);
  for (let y = 15; y < height - 15; y++) {
    for (let x = 15; x < width - 15; x++) {
      const i = y * width + x;
      if (pixelDifference(off, on, i * 4) > 18) pixels[i] = 1;
    }
  }
  const list = [];
  for (let i = 0; i < pixels.length; i++) {
    if (!pixels[i]) continue;
    pixels[i] = 0;
    const component = [i];
    let cx = 0, cy = 0;
    for (const p of component) {
      cx += p % width;
      cy += Math.floor(p / width);
      for (const neighbor of [p - width, p - 1, p + 1, p + width]) {
        if (!pixels[neighbor]) continue;
        pixels[neighbor] = 0;
        component.push(neighbor);
      }
    }
    if (component.length < 3) continue;
    cx /= component.length;
    cy /= component.length;
    const nearest = component.reduce((best, p) => {
      const d = Math.hypot(p % width - cx, Math.floor(p / width) - cy);
      return d < best.d ? { p, d } : best;
    }, { p: i, d: Infinity }).p;
    list.push({
      x: nearest % width,
      y: Math.floor(nearest / width),
      distanceFromCenter: Math.hypot(cx - width / 2, cy - height / 2),
    });
  }
  const candidates = [];
  for (const point of list.sort((a, b) => a.distanceFromCenter - b.distanceFromCenter)) {
    if (candidates.some(p => Math.hypot(p.x - point.x, p.y - point.y) < 9)) continue;
    candidates.push(point);
    if (candidates.length === 8) break;
  }
  return candidates;
}

async function repairedStation(page, plan) {
  expect(plan.siting.auditUrl).toBe('siting.json');
  const response = await page.request.get(`${DATA}coverage/${plan.siting.auditUrl}`);
  expect(response.ok()).toBe(true);
  const audit = await response.json();
  const repair = audit.moved.find(move => move.id === REPAIRED_SITE_ID);
  const site = plan.sites.find(t => t.id === REPAIRED_SITE_ID);
  expect(repair.reason).toContain('in-water-or-on-shore');
  expect(site.added).toBe(false);
  expect(site.shoreM).toBeGreaterThanOrEqual(plan.siting.minShoreM);
  expect([site.lat, site.lon]).toEqual([repair.to.lat, repair.to.lon]);
  expect([site.lat.toFixed(5), site.lon.toFixed(5)]).not.toEqual([repair.from.lat.toFixed(5), repair.from.lon.toFixed(5)]);
  return site;
}

async function focusRepairedStation(finder, inspector, site) {
  await finder.selectOption(site.id);
  await expect(inspector.getByRole('heading')).toHaveText(site.id);
  await finder.selectOption('');
  await expect(inspector).toHaveCount(0);
}

async function assertStationInspector(inspector, site) {
  await expect(inspector.getByRole('heading')).toHaveText(site.id);
  await expect(inspector).toContainText(`${site.h} м`);
  await expect(inspector).toContainText(site.lat.toFixed(5));
  await expect(inspector).toContainText(site.lon.toFixed(5));
}

async function visibleCanvasPoints(canvas, frame, candidates) {
  await canvas.scrollIntoViewIfNeeded();
  return canvas.evaluate((el, { width, height, candidates }) => {
    const r = el.getBoundingClientRect();
    return candidates.map(point => ({
      x: r.left + (point.x + .5) * r.width / width,
      y: r.top + (point.y + .5) * r.height / height,
    })).filter(({ x, y }) => document.elementFromPoint(x, y) === el);
  }, { width: frame.width, height: frame.height, candidates });
}

test.describe('region desktop · WebGL2', () => {
  test('renders and orbits the city, loads nearby footprints and picks an antenna', async ({ page, traffic }) => {
    test.setTimeout(75_000);
    const manifestResponse = page.waitForResponse(r => pathOf(r) === `${DATA}base/manifest.json`);
    const terrainResponse = page.waitForResponse(r => pathOf(r) === `${DATA}base/terrain.bin`);
    const planResponse = page.waitForResponse(r => pathOf(r) === `${DATA}coverage/plan.json`);
    const rasterResponse = page.waitForResponse(r => pathOf(r) === `${DATA}coverage/grid.bin`);
    const { view, experimentTraffic } = await enterExperiment(page, traffic);
    const canvas = view.locator('canvas');
    await expect(canvas).toBeVisible({ timeout: 20_000 });
    expect(await canvas.evaluate(el => el.getContext('webgl2') instanceof WebGL2RenderingContext)).toBe(true);

    const manifest = await (await manifestResponse).json();
    const plan = await (await planResponse).json();
    const repaired = await repairedStation(page, plan);
    const terrain = await (await terrainResponse).body();
    expect(terrain.length).toBe(manifest.terrain.cols * manifest.terrain.rows * 2);
    const distinctHeights = new Set();
    for (let i = 0; i < terrain.length; i += 2) {
      const h = terrain.readInt16LE(i);
      if (h !== -32768) distinctHeights.add(h);
    }
    expect(distinctHeights.size).toBeGreaterThan(30);
    expect(Math.min(...distinctHeights)).toBe(manifest.terrain.minM);
    expect(Math.max(...distinctHeights)).toBe(manifest.terrain.maxM);
    const raster = await (await rasterResponse).body();
    expect(raster.length).toBe(plan.grid.cols * plan.grid.rows);
    const counts = { base: 0, complete: 0 };
    let municipalSamples = 0;
    for (const code of raster) {
      if (code === plan.grid.legend.outside) continue;
      municipalSamples++;
      if (code & plan.grid.legend.baseTwoWay) counts.base++;
      if (code & plan.grid.legend.completeTwoWay) counts.complete++;
    }
    expect(counts.base).toBe(plan.scenarios.base.twoWay.rasterCovered);
    expect(counts.complete).toBe(plan.scenarios.complete.twoWay.rasterCovered);
    expect(municipalSamples - counts.complete).toBe(plan.scenarios.complete.twoWay.rasterUncovered);
    expect(counts.complete).toBeGreaterThan(counts.base);
    expect(plan.scenarios.base.count).toBe(525);
    expect(plan.scenarios.complete.count).toBe(plan.sites.length);
    expect(plan.scenarios.complete.count - plan.scenarios.base.count).toBe(plan.sites.filter(site => site.added).length);

    const frame = size => canvasPixels(page, canvas, size);
    await expect.poll(async () => centerTones(await frame()), { timeout: 10_000 }).toBeGreaterThan(16);
    const lod = view.getByRole('status');
    await expect(lod).toContainText(/общий вид/i);
    const overview = await frame();
    const compass = view.locator('.region-compass span');
    const heading = async () => {
      const style = await compass.evaluate(el => el.style.transform);
      return Number(style.match(/^rotate\(([^)]+)rad\)$/)?.[1]);
    };
    const fitHeading = await heading();
    expect(Number.isFinite(fitHeading)).toBe(true);
    expect([...experimentTraffic].filter(path => path.startsWith(TILES))).toEqual([]);
    const { points: [{ x, y }, ...moves], visible } = await orbitPath(canvas);
    await page.mouse.move(x, y);
    await page.mouse.down({ button: 'left' });
    try {
      for (const point of moves) {
        await page.mouse.move(point.x, point.y, { steps: 3 });
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
      }
    } finally {
      await page.mouse.up({ button: 'left' });
    }
    await expect.poll(async () => Math.abs(await heading() - fitHeading), {
      message: `Canvas accepted orbit (${x}, ${y}) → (${moves.at(-1).x}, ${moves.at(-1).y}), visible rect ${visible.join(', ')}; compass rotation in radians`,
      timeout: 10_000,
    }).toBeGreaterThan(.1);
    await expect.poll(async () => changedPixels(overview, await frame()), {
      message: 'Changed central canvas pixels after the live compass registered the orbit',
      timeout: 12_000,
    }).toBeGreaterThan(350);
    let orbitHeading = await heading();
    // Let the inertial compass settle before comparing a reset with the initial pose.
    await expect.poll(async () => {
      const current = await heading();
      const difference = Math.abs(orbitHeading - current);
      orbitHeading = current;
      return difference;
    }, { timeout: 12_000 }).toBeLessThan(.003);
    expect(Math.abs(orbitHeading - fitHeading)).toBeGreaterThan(.1);
    const orbit = await frame();
    await view.getByRole('button', { name: 'Весь город', exact: true }).click();
    await expect.poll(async () => changedPixels(orbit, await frame())).toBeGreaterThan(350);
    await expect.poll(async () => Math.abs(await heading() - fitHeading)).toBeLessThan(.03);
    await expect(lod).toContainText(/общий вид/i);

    const panel = page.locator('.region-panel');
    const scenarios = panel.locator('.region-stat strong');
    const coverageStats = panel.getByText(/не прошли.*точек сетки 20 м/);
    const missed = number => `не прошли ${number.toLocaleString('ru-RU')} из ${municipalSamples.toLocaleString('ru-RU')} точек сетки 20 м`;
    await expect(scenarios).toHaveText(String(plan.scenarios.base.count));
    await expect(coverageStats).toContainText(missed(municipalSamples - counts.base));
    const baseline = await frame();
    const complete = panel.getByRole('button', { name: 'С дополнениями' });
    await complete.click();
    await expect(complete).toHaveAttribute('aria-pressed', 'true');
    await expect(scenarios).toHaveText(String(plan.scenarios.complete.count));
    await expect(coverageStats).toContainText(missed(municipalSamples - counts.complete));
    await expect.poll(async () => changedPixels(baseline, await frame())).toBeGreaterThan(35);
    const direction = panel.getByRole('combobox', { name: 'Показатель покрытия' });
    await direction.selectOption('DL');
    await expect(coverageStats).toContainText(missed(plan.scenarios.complete.DL.rasterUncovered));
    await direction.selectOption('UL');
    await expect(coverageStats).toContainText(missed(plan.scenarios.complete.UL.rasterUncovered));
    await direction.selectOption('twoWay');
    await expect(coverageStats).toContainText(missed(municipalSamples - counts.complete));
    const coverage = panel.getByRole('checkbox', { name: 'Расчёт покрытия' });
    const covered = await frame();
    await coverage.uncheck();
    await expect.poll(async () => changedPixels(covered, await frame())).toBeGreaterThan(180);

    const structures = panel.getByRole('checkbox', { name: 'Здания', exact: true });
    const antennas = panel.getByRole('checkbox', { name: 'Антенны' });
    await structures.uncheck();
    await antennas.uncheck();
    const withWaterContext = await frame();
    await panel.getByRole('checkbox', { name: 'Дороги и вода' }).uncheck();
    await expect.poll(async () => changedPixels(withWaterContext, await frame()), {
      message: 'Toggling roads and water changes the composited map',
    }).toBeGreaterThan(8);
    await expect.poll(async () => variedReliefPatches(await frame()), {
      message: 'City-scale terrain retains area shading in multiple patches with map overlays off',
    }).toBeGreaterThanOrEqual(3);
    await structures.check();
    expect([...experimentTraffic].filter(path => path.startsWith(TILES))).toEqual([]);

    const nearby = [];
    page.on('response', response => {
      if (response.ok() && pathOf(response).startsWith(TILES)) nearby.push(response);
    });
    await page.getByRole('button', { name: 'Приблизить район C' }).click();
    await expect(lod).toContainText(/детальн(?:ый вид|ые контуры).*?\b[1-9]\d*\s+тайл.*?\b[1-9]\d*\s+здани/i);
    await expect.poll(() => nearby.length).toBeGreaterThan(0);
    // At arm's length the renderer requests a small tile subset, not the complete inventory.
    const nTiles = [...experimentTraffic].filter(path => path.startsWith(TILES)).length;
    expect(nTiles).toBeLessThan(manifest.tiles.length / 2);
    const tileBodies = new Map();
    await expect.poll(async () => {
      for (const response of nearby) {
        const pathname = pathOf(response);
        if (!tileBodies.has(pathname)) tileBodies.set(pathname, await response.json());
      }
      const buildings = [...tileBodies.values()].flatMap(tile => tile.buildings);
      const sources = new Set(buildings.map(([, , source]) => source));
      const heights = new Set(buildings.map(([, height]) => height));
      return sources.has('assumed') && (sources.has('height') || sources.has('levels')) && heights.size > 5;
    }).toBe(true);

    const detailed = await frame();
    await structures.uncheck();
    await expect.poll(async () => changedPixels(detailed, await frame())).toBeGreaterThan(8);
    await expect.poll(async () => variedReliefPatches(await frame()), {
      message: 'District terrain retains area shading in multiple patches with map overlays off',
    }).toBeGreaterThanOrEqual(3);
    const finder = panel.getByRole('combobox', { name: 'Найти точку' });
    const inspector = panel.locator('.region-site');
    await focusRepairedStation(finder, inspector, repaired);
    await view.getByRole('button', { name: 'Приблизить' }).click();
    const without = await frame(1400);
    await antennas.check();
    let withAntennas;
    await expect.poll(async () => {
      withAntennas = await frame(1400);
      return changedPixels(without, withAntennas);
    }).toBeGreaterThan(15);
    const targets = await visibleCanvasPoints(canvas, withAntennas, antennaPixelCandidates(without, withAntennas));
    expect(targets.length, 'At least one visible antenna marker should be reachable').toBeGreaterThan(0);
    for (const target of targets) {
      await page.mouse.click(target.x, target.y);
      if (await finder.inputValue() === repaired.id) break;
    }
    await assertStationInspector(inspector, repaired);

    const additionalSite = plan.sites.find(site => site.added);
    await finder.selectOption(additionalSite.id);
    await expect(inspector.getByRole('heading')).toHaveText(additionalSite.id);
    await expect(inspector).toContainText('Дополнительная позиция');
    await panel.getByRole('button', { name: 'Исходный' }).click();
    await expect(scenarios).toHaveText(String(plan.scenarios.base.count));
    await expect(finder.locator(`option[value="${additionalSite.id}"]`)).toHaveCount(0);
    await panel.getByRole('button', { name: /Вернуться к плану по спросу/ }).click();
    await expect(panel.getByRole('button', { name: 'Сейчас', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(scenarios).toHaveText('525');
  });
});

test.describe('region mobile · no WebGL', () => {
  test.use({ disableWebGL: true });

  test('375px local 2D plan remains interactive and does not request building tiles', async ({ page, traffic }) => {
    const planResponse = page.waitForResponse(r => pathOf(r) === `${DATA}coverage/plan.json`);
    const { view } = await enterExperiment(page, traffic, true);
    await expect(page.getByText(/не поддерживает WebGL2/i)).toBeVisible();
    const canvas = view.locator('canvas');
    await expect(canvas).toBeVisible();
    expect(await canvas.evaluate(el => el.getContext('2d') instanceof CanvasRenderingContext2D)).toBe(true);
    expect(await page.evaluate(() => document.createElement('canvas').getContext('webgl2') === null)).toBe(true);
    const repaired = await repairedStation(page, await (await planResponse).json());
    await expectNoOverflow(page);

    const frame = size => canvasPixels(page, canvas, size);
    const city = await frame();
    await page.getByRole('button', { name: 'Приблизить район C' }).tap();
    await expect.poll(async () => changedPixels(city, await frame())).toBeGreaterThan(120);
    const coverage = page.getByRole('checkbox', { name: 'Расчёт покрытия' });
    const filled = await frame();
    await coverage.uncheck();
    await expect.poll(async () => changedPixels(filled, await frame())).toBeGreaterThan(150);
    const antennas = page.getByRole('checkbox', { name: 'Антенны' });
    await antennas.uncheck();
    const finder = page.getByRole('combobox', { name: 'Найти точку' });
    const inspector = page.locator('.region-site');
    await focusRepairedStation(finder, inspector, repaired);
    const withWaterContext = await frame();
    await page.getByRole('checkbox', { name: 'Дороги и вода' }).uncheck();
    await expect.poll(async () => changedPixels(withWaterContext, await frame())).toBeGreaterThan(8);
    const without = await frame(500);
    await antennas.check();
    const onscreen = await frame(500);
    const targets = await visibleCanvasPoints(canvas, onscreen, antennaPixelCandidates(without, onscreen));
    expect(targets.length, 'Fallback renders a tappable antenna').toBeGreaterThan(0);
    for (const target of targets) {
      await page.touchscreen.tap(target.x, target.y);
      if (await finder.inputValue() === repaired.id) break;
    }
    await assertStationInspector(inspector, repaired);
    expect([...traffic].filter(path => path.startsWith(TILES))).toEqual([]);
    await expectNoOverflow(page);
  });
});
