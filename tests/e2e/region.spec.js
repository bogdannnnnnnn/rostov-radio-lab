import { expect, test as base } from '@playwright/test';

const ROOT = '/rostov-radio-lab/';
const DATA = `${ROOT}data/region/`;
const TILES = `${DATA}base/tiles/`;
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
      const distance = Math.abs(first.rgba[i] - second.rgba[i])
        + Math.abs(first.rgba[i + 1] - second.rgba[i + 1])
        + Math.abs(first.rgba[i + 2] - second.rgba[i + 2]);
      if (distance > threshold) count++;
    }
  }
  return count;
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

function redMarkerCandidates(off, on) {
  // Compare rendered frames with and without antennas. Pick only visible pixels
  // from that layer rather than predicting positions from source coordinates.
  const list = [];
  for (let i = 0; i < on.rgba.length; i += 4) {
    const r = on.rgba[i], g = on.rgba[i + 1], b = on.rgba[i + 2];
    if (r < g + 24 || r < b + 24 || r - g < off.rgba[i] - off.rgba[i + 1] + 20) continue;
    const x = (i / 4) % on.width;
    const y = Math.floor(i / 4 / on.width);
    if (x < 15 || y < 15 || x > on.width - 15 || y > on.height - 15) continue;
    list.push({ x, y, score: r - g - Math.hypot(x - on.width / 2, y - on.height / 2) * 0.1 });
  }
  const candidates = [];
  for (const point of list.sort((a, b) => b.score - a.score)) {
    if (candidates.some(p => Math.hypot(p.x - point.x, p.y - point.y) < 9)) continue;
    candidates.push(point);
    if (candidates.length === 8) break;
  }
  return candidates;
}

test.describe('region desktop · WebGL2', () => {
  test('renders and orbits the city, loads nearby footprints and picks an antenna', async ({ page, traffic }) => {
    test.setTimeout(75_000);
    const manifestResponse = page.waitForResponse(r => pathOf(r) === `${DATA}base/manifest.json`);
    const terrainResponse = page.waitForResponse(r => pathOf(r) === `${DATA}base/terrain.bin`);
    const planResponse = page.waitForResponse(r => pathOf(r) === `${DATA}coverage/plan.json`);
    const rasterResponse = page.waitForResponse(r => pathOf(r) === `${DATA}coverage/grid.bin`);
    const view = await enterRegion(page, traffic);
    const canvas = view.locator('canvas');
    await expect(canvas).toBeVisible({ timeout: 20_000 });
    expect(await canvas.evaluate(el => el.getContext('webgl2') instanceof WebGL2RenderingContext)).toBe(true);

    const manifest = await (await manifestResponse).json();
    const plan = await (await planResponse).json();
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
    await expect.poll(async () => {
      const { rgba, width, height } = await frame();
      const tones = new Set();
      for (let y = Math.ceil(height * .2); y < height * .8; y++) {
        for (let x = Math.ceil(width * .2); x < width * .8; x++) tones.add(rgba[(y * width + x) * 4 + 1]);
      }
      return tones.size;
    }, { timeout: 10_000 }).toBeGreaterThan(16);
    const lod = view.getByRole('status');
    await expect(lod).toContainText(`Общий вид: ${manifest.counts.overviewRecords} упрощённых зданий`);
    const overview = await frame();
    const compass = view.locator('.region-compass span');
    const heading = async () => {
      const style = await compass.evaluate(el => el.style.transform);
      return Number(style.match(/^rotate\(([^)]+)rad\)$/)?.[1]);
    };
    const fitHeading = await heading();
    expect(Number.isFinite(fitHeading)).toBe(true);
    expect([...traffic].filter(path => path.startsWith(TILES))).toEqual([]);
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
    await expect(lod).toContainText('Общий вид');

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
    const coverage = panel.getByRole('checkbox', { name: 'Расчёт покрытия' });
    const covered = await frame();
    await coverage.uncheck();
    await expect.poll(async () => changedPixels(covered, await frame())).toBeGreaterThan(180);

    const nearby = [];
    page.on('response', response => {
      if (response.ok() && pathOf(response).startsWith(TILES)) nearby.push(response);
    });
    await page.getByRole('button', { name: 'Приблизить район C' }).click();
    await expect(lod).toContainText(/Детальный вид: загружено [1-9]\d* тайлов, [1-9]\d* зданий/);
    await expect(lod).toContainText('Рельеф SRTM');
    await expect.poll(() => nearby.length).toBeGreaterThan(0);
    // At arm's length the renderer requests a small tile subset, not the complete inventory.
    const nTiles = [...traffic].filter(path => path.startsWith(TILES)).length;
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

    const structures = panel.getByRole('checkbox', { name: 'Здания', exact: true });
    const detailed = await frame();
    await structures.uncheck();
    await expect(lod).toContainText('Слой зданий выключен');
    await expect.poll(async () => changedPixels(detailed, await frame())).toBeGreaterThan(8);
    await view.getByRole('button', { name: 'Приблизить' }).click();
    const antennas = panel.getByRole('checkbox', { name: 'Антенны' });
    await antennas.uncheck();
    const without = await frame(1400);
    await antennas.check();
    await expect.poll(async () => changedPixels(without, await frame(1400))).toBeGreaterThan(15);
    const withAntennas = await frame(1400);
    const targets = redMarkerCandidates(without, withAntennas);
    expect(targets.length, 'At least one visible antenna marker should be reachable').toBeGreaterThan(0);
    const content = await canvas.boundingBox();
    const inspector = panel.locator('.region-site');
    for (const target of targets) {
      await canvas.click({ position: {
        x: (target.x + 0.5) * content.width / withAntennas.width,
        y: (target.y + 0.5) * content.height / withAntennas.height,
      } });
      if (await inspector.isVisible()) break;
    }
    await expect(inspector.getByRole('heading')).toBeVisible();
    const id = await inspector.getByRole('heading').textContent();
    const picked = plan.sites.find(site => site.id === id);
    expect(picked, `Rendered antenna ${id} is in the published site plan`).toBeDefined();
    await expect(inspector).toContainText(`${picked.h} м`);
    await expect(inspector).toContainText(picked.lat.toFixed(5));
    await expect(inspector).toContainText(picked.lon.toFixed(5));

    const additionalSite = plan.sites.find(site => site.added);
    const finder = panel.getByRole('combobox', { name: 'Найти точку' });
    await finder.selectOption(additionalSite.id);
    await expect(inspector.getByRole('heading')).toHaveText(additionalSite.id);
    await expect(inspector).toContainText('Дополнительная позиция');
    await panel.getByRole('button', { name: 'Исходный' }).click();
    await expect(scenarios).toHaveText(String(plan.scenarios.base.count));
    await expect(finder.locator(`option[value="${additionalSite.id}"]`)).toHaveCount(0);
  });
});

test.describe('region mobile · no WebGL', () => {
  test.use({ disableWebGL: true });

  test('375px local 2D plan remains interactive and does not request building tiles', async ({ page, traffic }) => {
    const view = await enterRegion(page, traffic, true);
    await expect(page.getByText(/не поддерживает WebGL2/i)).toBeVisible();
    const canvas = view.locator('canvas');
    await expect(canvas).toBeVisible();
    expect(await canvas.evaluate(el => el.getContext('2d') instanceof CanvasRenderingContext2D)).toBe(true);
    expect(await page.evaluate(() => document.createElement('canvas').getContext('webgl2') === null)).toBe(true);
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
    const without = await frame(500);
    await antennas.check();
    const onscreen = await frame(500);
    const target = redMarkerCandidates(without, onscreen)[0];
    expect(target, 'Fallback renders a tappable antenna').toBeDefined();
    const bounds = await canvas.boundingBox();
    await canvas.tap({ position: {
      x: (target.x + 0.5) * bounds.width / onscreen.width,
      y: (target.y + 0.5) * bounds.height / onscreen.height,
    } });
    const inspector = page.locator('.region-site');
    await expect(inspector.getByRole('heading')).toBeVisible();
    await expect(inspector).toContainText('Высота антенны');
    expect([...traffic].filter(path => path.startsWith(TILES))).toEqual([]);
    await expectNoOverflow(page);
  });
});
