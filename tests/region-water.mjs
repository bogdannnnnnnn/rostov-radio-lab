// Focused Chromium test of the public terrain-conditioning API, with real shipped inputs.
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { chromium } from '@playwright/test';

const read = path => readFileSync(new URL(path, import.meta.url));
const terrain = JSON.parse(read('../public/data/region/base/manifest.json')).terrain;
const bytes = read(`../public/data/region/base/${terrain.url}`);
const hydro = JSON.parse(read('../public/data/region/hydro.json'));
const source = read('../src/features/region-water.js').toString('utf8');
const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const browser = await chromium.launch(!process.env.CI && existsSync(chrome)
  ? { executablePath: chrome } : { channel: 'chromium' });
try {
  const page = await browser.newPage();
  const samples = await page.evaluate(async ({ terrain, bytes, hydro, source }) => {
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    try {
      const { waterAt, prepareWaterTerrain } = await import(url);
      const raw = Uint8Array.from(atob(bytes), c => c.charCodeAt(0));
      const view = new DataView(raw.buffer);
      const values = Int16Array.from({ length: raw.byteLength / 2 }, (_, i) => view.getInt16(2 * i, true));
      const vertex = (e, n) => (n - terrain.south) / terrain.step * terrain.cols + (e - terrain.west) / terrain.step;
      const { levels, terrain: corrected } = prepareWaterTerrain({ ...terrain, values }, hydro);
      const at = (e, n) => {
        const index = vertex(e, n), polygon = waterAt(hydro, e, n);
        return { polygon, raw: values[index], corrected: corrected.values[index], level: levels[polygon] ?? null };
      };
      return {
        levels: levels.length,
        don: [[2320, -7280], [4720, -5760], [400, -8240], [15040, -2880]].map(([e, n]) => at(e, n)),
        island: waterAt(hydro, 11809, -5618),
        upland: [[8400, -3200], [0, 0]].map(([e, n]) => at(e, n)),
      };
    } finally { URL.revokeObjectURL(url); }
  }, { terrain, bytes: bytes.toString('base64'), hydro, source });
  assert.equal(samples.levels, hydro.polygons.length);
  assert.equal(samples.island, -1, 'Real island hole stays outside the water component');
  assert.equal(samples.don[0].raw, 28, 'Known Don vertex captures the SRTM bank spike');
  assert(samples.don[0].level < 28, 'Component water surface must not follow the SRTM spike');
  assert(samples.don.every(s => s.polygon === samples.don[0].polygon && s.polygon >= 0));
  assert(samples.don.every(s => s.level === samples.don[0].level
    && s.corrected < s.level && s.level - s.corrected < 3),
  `Don vertices should lie beneath one level surface: ${JSON.stringify(samples.don)}`);
  assert(samples.upland.every(s => s.polygon === -1 && s.raw === s.corrected),
    'Distant dry SRTM vertices are unchanged');
  console.log('Don / island / upland terrain controls:', samples);
} finally {
  await browser.close();
}
