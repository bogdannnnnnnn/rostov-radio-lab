import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { localUTM, waterSiteCheck } from '../scripts/check-region.mjs';

const load = name => JSON.parse(readFileSync(new URL(`../public/data/${name}`, import.meta.url)));
const manifest = load('region/base/manifest.json');
const hydro = load('region/hydro.json').polygons;
const formerSites = load('city/city.json').sites[0];
const check = (x, y) => waterSiteCheck(manifest.boundary, hydro, x, y, 60);

test('the published hydro veto separates the Don, dry land, and an interior island', () => {
  for (const point of [[4720, -5751], [389, -8207], [15012, -2880]]) {
    const result = check(...point);
    assert.equal(result.inCity, true);
    assert.equal(result.reason, 'water');
  }
  const island = check(11809, -5618);
  assert.equal(island.reason, null);
  assert(island.shoreDistanceM > 70 && island.shoreDistanceM < 80,
    'The island is dry, but its interior ring is still a nearby shore');
  assert.equal(check(8395, -3212).reason, null);
  assert.equal(check(manifest.extent[0] - 100, manifest.extent[1]).reason, 'outside-city');
});

test('historical wet and dry-but-too-close sites both fail the shoreline veto', () => {
  const original = id => {
    const site = formerSites.find(s => s.site_id === id);
    return check(...localUTM(+site.lon, +site.lat, manifest.originUTM));
  };
  assert.equal(original('170').reason, 'water');
  const near = original('90');
  assert.equal(near.wet, false);
  assert.equal(near.reason, 'shore-clearance');
  assert(near.shoreDistanceM > 12 && near.shoreDistanceM < 14);
  assert.equal(original('1').reason, null);
});
