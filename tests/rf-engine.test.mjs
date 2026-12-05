import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  bestUL, budget, frameFractions, getRole, overhead, range, requiredSINR, runReferenceChecks,
} from '../src/rf/engine.js';
import { LTE_DL_TBS, LTE_UL_TBS } from '../src/rf/consts.js';

const fixtures = new URL('./fixtures/rf/', import.meta.url);
const refFile = new URL('ref_example.json', fixtures);
const tableFile = new URL('lte_tbs_rows.csv', fixtures);
const load = (url) => readFileSync(url, 'utf8');
const csv = (url) => load(url).trim().split(/\r?\n/).map((s) => s.split(','));
const close = (actual, expected, tolerance, label) => {
  assert.ok(Number.isFinite(actual), `${label}: nonfinite actual ${actual}`);
  const error = Math.abs(actual - expected);
  assert.ok(error <= tolerance, `${label}: ${actual} vs ${expected}; absolute error ${error} > ${tolerance}`);
  return error;
};

test('worked example: 22 deterministic calculations, Monte Carlo explicitly MATLAB-only', (t) => {
  const report = runReferenceChecks();
  assert.deepEqual([report.total, report.deterministic, report.passed, report.failed, report.skipped], [23, 22, 22, 0, 1]);
  assert.equal(report.cases.find(({ name }) => name === 'sim_dl').status, 'matlab-only');
  for (const { name, actual, maxError, pass } of report.cases.filter(({ status }) => status !== 'matlab-only')) {
    assert.ok(pass, `${name}: actual ${actual}, absolute error ${maxError}`);
  }
  const margins = report.cases.filter(({ name }) => name.startsWith('margin_mix'));
  const radii = report.cases.filter(({ name }) => name.startsWith('cell_range'));
  t.diagnostic(`n40 errors: max margin ${Math.max(...margins.map((c) => c.maxError))} dB; max radius ${Math.max(...radii.map((c) => c.maxError))} m`);
});

test('browser reference expectations and LTE TBS rows agree with the MATLAB fixtures', () => {
  const ref = JSON.parse(load(refFile));
  const expected = {
    frame_fraction: [ref.fdl, ref.ful], bs_gain: ref.g, overhead: ref.oh, required_sinr: ref.sinr_req,
    'link_budget DL': [ref.dl.se, ref.dl.sinr, ref.dl.hw], ul_best_nrb: [ref.ul.n_rb, ref.ul.sinr, ref.ul.hw],
    pl_uma: ref.uma, pl_rma: ref.rma, pl_hata: ref.hata, peak_rate_nr: [ref.peak_dl, ref.peak_ul],
    peak_rate_lte: ref.lte, sim_dl: ref.mc.se_avg,
  };
  for (const [model, loss] of Object.entries(ref.o2i)) expected[`o2i_loss ${model}`] = loss;
  for (const [cls, row] of Object.entries(ref.cls)) {
    expected[`margin_mix ${cls}`] = row.UL_margin;
    expected[`cell_range ${cls}`] = row.R;
  }
  assert.deepEqual(Object.fromEntries(runReferenceChecks().cases.map((c) => [c.name, c.expected])), expected);
  const [ulTbs, dlTbs] = csv(tableFile);
  assert.deepEqual(LTE_DL_TBS, dlTbs.map(Number));
  assert.deepEqual(LTE_UL_TBS, ulTbs.map(Number));
});

const coverageCols = {
  marginDL_dB: 'marginDL', marginUL_dB: 'marginUL', MAPL_DL_dB: 'maplDL', MAPL_UL_dB: 'maplUL',
  R_DL_m: 'rDL', R_UL_m: 'rUL', R_m: 'r', ISD_m: 'isd', sites_km2: 'density',
};
const budgetCols = {
  '3': 'txPower', '4+5': 'txGain', '8': 'txLoss', '9': 'eirp', '11': 'rxGain',
  '12': 'rxLoss', '13': 'nf', '17': 'bandwidthHz', '18': 'noise', '-': 'im',
  '19': 'sinr', '22': 'sens', '23': 'hw',
};

for (const [role, chosen] of [['A', 10], ['B', 19], ['C', 72]]) {
  test(`role ${role}: UL sweep chooses ${chosen} RBs by the 0.5 dB rule`, () => {
    const L = getRole(role);
    const result = bestUL(role, L.rUL);
    assert.equal(result.bestRB, chosen);
    assert.equal(result.points.length, L.nRB);
    assert.equal(result.hw, budget(role, 'UL', L.rUL, chosen).hw);
    const actualMax = Math.max(...result.points.filter((b) => b.feasible).map((b) => b.hw));
    assert.equal(result.maxHW, actualMax);
    assert.ok(result.best.hw >= actualMax - 0.5);
    assert.ok(result.points.filter((b) => b.rb < chosen).every((b) => !b.feasible || b.hw < actualMax - 0.5));
    assert.equal(result.points[0].rb, 1);
    assert.equal(result.points.at(-1).rb, L.nRB);
  });

  const budgetFile = new URL(`${role}/budget_TR37910.csv`, fixtures);
  const coverageFile = new URL(`${role}/coverage.csv`, fixtures);
  test(`role ${role}: MATLAB CSV parity, DL/UL budget and all four morphologies`, (t) => {
    const L = getRole(role);
    const dl = budget(role, 'DL', L.rDL, L.nRB);
    const ul = bestUL(role, L.rUL).best;
    let budgetError = 0, radiusError = 0, lossError = 0;
    const [, ...budgetRows] = csv(budgetFile);
    assert.equal(budgetRows.length, 13);
    for (const [item, label, expectedDL, expectedUL] of budgetRows) {
      const field = budgetCols[item];
      assert.ok(field, `unexpected budget field ${label}`);
      for (const [b, expected] of [[dl, expectedDL], [ul, expectedUL]]) {
        const error = close(b[field], Number(expected), 1e-10, `${b.link} ${label}`);
        if (field !== 'bandwidthHz') budgetError = Math.max(budgetError, error);
      }
    }

    const [header, ...coverageRows] = csv(coverageFile);
    assert.deepEqual(coverageRows.map(([name]) => name), ['dense', 'urban', 'suburban', 'rural']);
    for (const [cls, ...values] of coverageRows) {
      const actual = range(role, cls);
      assert.equal(actual.feasible, true);
      assert.equal(actual.nRB, chosen);
      for (const [i, expected] of values.entries()) {
        const column = header[i + 1];
        if (column === 'limitingLink') {
          assert.equal(actual.limitingLink, expected === '1' ? 'DL' : 'UL');
          continue;
        }
        const isDistance = column.endsWith('_m');
        const error = close(actual[coverageCols[column]], Number(expected), isDistance ? 1e-6 : 1e-8, `${cls} ${column}`);
        if (isDistance) radiusError = Math.max(radiusError, error);
        if (column.endsWith('_dB')) lossError = Math.max(lossError, error);
      }
    }
    t.diagnostic(`max budget ${budgetError} dB/dBm; max coverage margin/MAPL ${lossError} dB; max radius/ISD ${radiusError} m`);
  });
}

test('frame fractions include S-slot symbols but never guard symbols', () => {
  assert.deepEqual(frameFractions('A'), { fdl: 1, ful: 1 });
  assert.deepEqual(frameFractions('C'), { fdl: 52 / 70, ful: 16 / 70 });
  assert.deepEqual(frameFractions({ tech: 'LTE', duplex: 'TDD', cfg: 1, ssf: 7 }), { fdl: 76 / 140, ful: 56 / 140 });
  assert.deepEqual(frameFractions({ tech: 'NR', duplex: 'TDD', pattern: 'DSF', slotFormat: 45 }), { fdl: 20 / 42, ful: 6 / 42 });
  assert.equal(frameFractions({ tech: 'NR', duplex: 'TDD', pattern: 'DF', slotFormat: 6 }), null);
});

test('input bounds and infeasibility do not invent hardware or coverage', () => {
  assert.equal(getRole('toString'), null);
  assert.equal(budget('A', 'bad', 1, 25).reason, 'invalid-input');
  assert.equal(budget('A', 'UL', Number.NaN, 25).hw, null);
  const clamped = budget('A', 'UL', -2, 1e3, -0.5);
  assert.deepEqual([clamped.rateMbps, clamped.nRB, clamped.eta, clamped.sinr], [0, 50, 0, -10]);
  assert.equal(budget('A', 'UL', 0.256, -8).nRB, 1);
  assert.equal(budget('A', 'UL', 0.256, 200, 1).hw, null);
  assert.equal(budget('A', 'UL', 0.256, 200, 1).reason, 'unbounded-interference-margin');
  assert.equal(requiredSINR(0, 'DL'), -10);
  assert.equal(overhead('unknown', 'DL'), null);

  const absent = bestUL('A', 1e4);
  assert.equal(absent.bestRB, null);
  assert.equal(absent.hw, null);
  assert.ok(absent.points.every((b) => !b.feasible && b.reason === 'spectral-efficiency-cap'));
  const asymmetric = range('A', 'urban', { rUL: 1e4 });
  assert.ok(asymmetric.rDL > 0);
  assert.equal(asymmetric.rUL, null);
  assert.equal(asymmetric.r, null);
  assert.equal(asymmetric.maplUL, null);
  assert.equal(asymmetric.reasonUL, 'spectral-efficiency-cap');
  assert.equal(range('A', 'urban', { eta: 0.999999, pEdge: 1 }).reasonUL, 'range-below-bracket');
  assert.equal(range('A', 'rural', { eta: 0, rDL: 0, pEdge: 0 }).reasonDL, 'range-above-bracket');
  assert.equal(range('A', 'urban', { pEdge: NaN }).reason, 'invalid-input');
  assert.equal(range('A', 'unknown').reason, 'invalid-input');
});

test('coverage responds to scenario inputs and rural uses car loss, not pHL', () => {
  const u = range('C', 'urban');
  assert.ok(range('C', 'urban', { pEdge: 0.95 }).r < u.r);
  assert.ok(range('C', 'urban', { pHL: 0.8 }).r < u.r);
  assert.ok(range('C', 'urban', { eta: 0.7 }).r < u.r);
  assert.ok(range('C', 'urban', { rUL: 2 }).r < u.r);
  assert.equal(range('C', 'rural', { pHL: 0.9 }).r, range('C', 'rural', { pHL: 0 }).r);
  assert.equal(range('B', 'urban', { pHL: 4 }).r, range('B', 'urban', { pHL: 1 }).r);
});
