import { PASSPORTS, CLASSES, LTE_DL_TBS, LTE_UL_TBS, REFERENCE } from './consts.js';

// Scalar port of the MATLAB layer model. Rates in Mbps at the public API;
// W/bandwidthHz in Hz, frequencies in GHz, distances in m, powers in dBm,
// gains/losses/SINR in dB, SE in bit/s/Hz. Fractions and probabilities are 0..1.
const finite = Number.isFinite;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const key = (x) => typeof x === 'string' ? x.trim().toUpperCase() : '';
const macroscopicMin = 10;
const macroscopicMax = 10000;
const calibratedMax = 5000;
const probabilityEpsilon = 1e-12;
const hUT = 1.5;

export function getRole(role) {
  const id = key(role);
  if (!Object.hasOwn(PASSPORTS, id)) return null;
  const L = PASSPORTS[id];
  const pBS = L.tech === 'NR' ? 44 + 10 * Math.log10(L.bw / 20) : 46 + 10 * Math.log10(L.bw / 10);
  const { fdl, ful } = frameFractions(L);
  return { ...L, role: id, pBS, fdl, ful, pEdge: 0.90, eta: 0.5,
    etaDL: 0.5, etaUL: 0.5, pHL: [CLASSES.dense.pHL, CLASSES.urban.pHL] };
}

export function getClass(cls) {
  const name = key(cls).toLowerCase();
  return Object.hasOwn(CLASSES, name) ? { ...CLASSES[name] } : null;
}

const ltePatterns = ['DSUUUDSUUU', 'DSUUDDSUUD', 'DSUDDDSUDD', 'DSUUUDDDDD',
  'DSUUDDDDDD', 'DSUDDDDDDD', 'DSUUUDSUUD'];
const lteDwpts = [3, 9, 10, 11, 12, 3, 9, 10, 11, 6];
const nrFormats = new Map([
  [0, [14, 0]], [1, [0, 14]], [2, [0, 0]], [28, [12, 1]], [29, [11, 1]],
  [30, [10, 1]], [31, [11, 2]], [32, [10, 2]], [45, [6, 6]],
]);

/** MATLAB frame_fraction: accepts a role name or a laboratory duplex passport. */
export function frameFractions(role) {
  const L = typeof role === 'string' ? getRole(role) : role;
  if (!L) return null;
  if (key(L.duplex) === 'FDD') return { fdl: 1, ful: 1 };
  if (key(L.duplex) !== 'TDD') return null;
  let pattern, nd, nu;
  if (key(L.tech) === 'LTE') {
    if (!Number.isInteger(L.cfg) || !Number.isInteger(L.ssf)) return null;
    pattern = ltePatterns[L.cfg];
    nd = lteDwpts[L.ssf];
    if (!pattern || nd === undefined) return null;
    nu = 0;
  } else if (key(L.tech) === 'NR') {
    pattern = key(L.pattern);
    if (!nrFormats.has(L.slotFormat)) return null;
    [nd, nu] = nrFormats.get(L.slotFormat);
  } else return null;
  if (!/^[DUSF]+$/.test(pattern)) return null;
  let dl = 0, ul = 0;
  for (const slot of pattern) {
    if (slot === 'D') dl += 14;
    if (slot === 'U') ul += 14;
    if (slot === 'S') { dl += nd; ul += nu; }
  }
  return { fdl: dl / (14 * pattern.length), ful: ul / (14 * pattern.length) };
}

export function bsGain(nElem) {
  return finite(nElem) && nElem > 0 ? 8 + 10 * Math.log10(nElem / 2) : null;
}

export function overhead(tech, link) {
  const d = key(link);
  if (d !== 'DL' && d !== 'UL') return null;
  if (key(tech) === 'NR') return d === 'DL' ? 0.14 : 0.08;
  if (key(tech) === 'LTE') return d === 'DL' ? 3 / 14 : 2 / 14;
  return null;
}

export function requiredSINR(se, link) {
  const d = key(link);
  if (!finite(se) || se < 0 || (d !== 'DL' && d !== 'UL')) return null;
  const k = d === 'DL' ? 0.6 : 0.4;
  const x = Math.LN2 * se / k;
  // For large x, log(expm1(x)) = x to machine precision; avoid overflow.
  const db = x > 700 ? (10 * Math.LOG10E) * x : 10 * Math.log10(Math.expm1(x));
  return finite(db) || db === -Infinity ? Math.max(db, -10) : null;
}

function computeBudget(L, link, rateMbps, nRB, eta) {
  const d = key(link);
  const out = { role: L?.role ?? null, link: d, nRB: null, rateMbps: null, eta: null,
    frac: null, overhead: null, bandwidthHz: null, W: null, maxSE: null, se: null,
    maxRateMbps: null, im: null, nf: null, txPower: null, txGain: null, txLoss: null,
    rxGain: null, rxLoss: null, sinr: null, noise: null, sens: null, eirp: null, hw: null,
    feasible: false, reason: null };
  if (!L || (d !== 'DL' && d !== 'UL') || ![rateMbps, nRB, eta].every(finite)) {
    return { ...out, reason: 'invalid-input' };
  }
  nRB = clamp(Math.round(nRB), 1, L.nRB);
  rateMbps = Math.max(0, rateMbps);
  eta = clamp(eta, 0, 1);
  const { fdl, ful } = frameFractions(L);
  const dl = d === 'DL';
  const frac = dl ? fdl : ful;
  const nf = dl ? L.nfUE : L.nfBS;
  const txPower = dl ? L.pBS : L.pUE;
  const txGain = dl ? bsGain(L.nElem) : 0;
  const txLoss = dl ? L.lossBS : L.lossUE;
  const rxGain = dl ? 10 * Math.log10(L.nUErx / 2) : bsGain(L.nElem);
  const rxLoss = dl ? L.lossUE : L.lossBS;
  const eirp = txPower + txGain - txLoss;
  const maxSE = dl ? L.thrMaxDL : L.thrMaxUL;
  const oh = overhead(L.tech, d);
  const W = nRB * 12 * L.scs * 1e3;
  const effectiveHz = W * frac * (1 - oh);
  const maxRateMbps = maxSE * effectiveHz / 1e6;
  const rawSE = rateMbps / (effectiveHz / 1e6);
  const se = finite(rawSE) ? rawSE : null;
  const sinr = requiredSINR(se, d);
  const noise = -174 + nf + 10 * Math.log10(W);
  const im = eta === 1 ? null : (-10 * Math.log1p(-eta) / Math.LN10 || 0);
  const rawSens = im === null || sinr === null ? null : noise + im + sinr;
  const sens = finite(rawSens) ? rawSens : null;
  const hw = sens === null ? null : eirp - sens + rxGain - rxLoss;
  const reason = eta === 1 ? 'unbounded-interference-margin'
    : effectiveHz === 0 ? 'no-frame-resources'
    : rateMbps > maxRateMbps ? 'spectral-efficiency-cap'
    : hw === null ? 'invalid-budget' : null;
  return { ...out, nRB, rateMbps, eta, frac, overhead: oh, bandwidthHz: W, W, maxSE, se,
    maxRateMbps, im, nf, txPower, txGain, txLoss, rxGain, rxLoss, sinr, noise, sens, eirp,
    hw, feasible: reason === null, reason };
}

/**
 * MATLAB link_budget. Finite negative rates clamp to 0; RBs round and clamp
 * to the carrier. Eta clamps to [0,1]; 1 has no finite hardware budget in this
 * model. Over-cap fields can describe the hypothetical link, not coverage.
 */
export function budget(role, link, rateMbps, nRB, eta = 0.5) {
  return computeBudget(getRole(role), link, rateMbps, nRB, eta);
}

function sweepUL(L, rateMbps, eta, tol) {
  if (!L || ![rateMbps, eta, tol].every(finite)) {
    return { bestRB: null, hw: null, points: [], best: null, maxHW: null, feasible: false, reason: 'invalid-input' };
  }
  tol = Math.max(0, tol);
  const points = Array.from({ length: L.nRB }, (_, i) => ({
    ...computeBudget(L, 'UL', rateMbps, i + 1, eta), rb: i + 1,
  }));
  let maxHW = -Infinity;
  for (const b of points) if (b.feasible) maxHW = Math.max(maxHW, b.hw);
  const best = points.find((b) => b.feasible && b.hw >= maxHW - tol) ?? null;
  return { bestRB: best?.rb ?? null, hw: best?.hw ?? null, points, best,
    maxHW: best ? maxHW : null, feasible: !!best, reason: best ? null : points.at(-1).reason };
}

/** MATLAB ul_best_nrb: first feasible allocation within tol dB of best hardware. */
export function bestUL(role, rateMbps, eta = 0.5, tol = 0.5) {
  return sweepUL(getRole(role), rateMbps, eta, tol);
}

export function o2iLoss(fc, model) {
  if (!finite(fc) || fc <= 0) return null;
  const glass = 2 + 0.2 * fc, irr = 23 + 0.3 * fc, concrete = 5 + 4 * fc;
  switch (key(model)) {
    case 'LOW': return { mu: 5 - 10 * Math.log10(0.3 * 10 ** (-glass / 10) + 0.7 * 10 ** (-concrete / 10)) + 25 / 6, sigma: 4.4 };
    case 'HIGH': return { mu: 5 - 10 * Math.log10(0.7 * 10 ** (-irr / 10) + 0.3 * 10 ** (-concrete / 10)) + 25 / 6, sigma: 6.5 };
    case 'CAR': return { mu: 9, sigma: 5 };
    default: return null;
  }
}

// P(Z >= x) for a nonnegative standard-normal x. Integrate the normal via
// the convergent central series; in the tail use the continued fraction for
// Mills' ratio to avoid loss of significance in 0.5 - integral.
function normalTail(x) {
  const density = Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI);
  if (x >= 3) {
    let tail = 0;
    for (let k = 48; k >= 1; k--) tail = k / (x + tail);
    return density / (x + tail);
  }
  let term = x, sum = x;
  for (let k = 3; k <= 201; k += 2) {
    term *= x * x / k;
    const next = sum + term;
    if (next === sum) break;
    sum = next;
  }
  return 0.5 - density * sum;
}

function cdf(x) {
  return x < 0 ? normalTail(-x) : 1 - normalTail(x);
}

function bisect(f, lo, hi) {
  // Accept a nondecreasing function already bracketed on [lo, hi].
  if (f(lo) === 0) return lo;
  if (f(hi) === 0) return hi;
  for (let i = 0; i < 80; i++) {
    const mid = lo + (hi - lo) / 2;
    if (mid === lo || mid === hi) break;
    const v = f(mid);
    if (v === 0) return mid;
    if (v < 0) lo = mid;
    else hi = mid;
  }
  return lo + (hi - lo) / 2;
}

/** MATLAB margin_mix: dB quantile of the indoor mixture or rural car loss. */
export function marginMix(fc, pHL, sf, pEdge, indoor) {
  if (![fc, pHL, sf, pEdge].every(finite) || fc <= 0 || sf < 0 || typeof indoor !== 'boolean') return null;
  pHL = clamp(pHL, 0, 1);
  pEdge = clamp(pEdge, probabilityEpsilon, 1 - probabilityEpsilon);
  const lo = o2iLoss(fc, indoor ? 'low' : 'car');
  const hi = indoor ? o2iLoss(fc, 'high') : lo;
  if (![lo.mu, hi.mu].every(finite)) return null;
  const sL = Math.hypot(sf, lo.sigma), sH = Math.hypot(sf, hi.sigma);
  const span = 40 * Math.max(sL, sH);
  if (!finite(span)) return null;
  const f = pEdge > 0.5
    ? (x) => (1 - pEdge) - ((1 - pHL) * cdf((lo.mu - x) / sL) + pHL * cdf((hi.mu - x) / sH))
    : (x) => (1 - pHL) * cdf((x - lo.mu) / sL) + pHL * cdf((x - hi.mu) / sH) - pEdge;
  return bisect(f, Math.min(lo.mu, hi.mu) - span, Math.max(lo.mu, hi.mu) + span);
}

export function plUma(d2d, fc, hBS, hMobile = hUT) {
  if (![d2d, fc, hBS, hMobile].every(finite) || d2d < 0 || fc < 0.5 || fc > 100) return null;
  const dz = hBS - hMobile;
  const logD = Math.log10(Math.hypot(d2d, dz));
  const bp = 4 * (hBS - 1) * (hMobile - 1) * fc * 1e9 / 3e8;
  const f = 20 * Math.log10(fc);
  const los = d2d <= bp ? 28 + 22 * logD + f : 28 + 40 * logD + f - 9 * Math.log10(bp ** 2 + dz ** 2);
  const pl = Math.max(los, 13.54 + 39.08 * logD + f - 0.6 * (hMobile - 1.5));
  return finite(pl) ? pl : null;
}

export function plRma(d2d, fc, hBS, hMobile, h, W) {
  if (![d2d, fc, hBS, hMobile, h, W].every(finite) || d2d < 0 || fc < 0.5 || fc > 30
      || h < 5 || h > 50 || W < 5 || W > 50) return null;
  const d = Math.hypot(d2d, hBS - hMobile);
  const bp = 2 * Math.PI * hBS * hMobile * fc * 1e9 / 3e8;
  const first = (x) => 20 * Math.log10(40 * Math.PI * x * fc / 3) + Math.min(0.03 * h ** 1.72, 10) * Math.log10(x)
    - Math.min(0.044 * h ** 1.72, 14.77) + 0.002 * Math.log10(h) * x;
  const los = d2d <= bp ? first(d) : first(bp) + 40 * Math.log10(d / bp);
  const nlos = 161.04 - 7.1 * Math.log10(W) + 7.5 * Math.log10(h)
    - (24.37 - 3.7 * (h / hBS) ** 2) * Math.log10(hBS)
    + (43.42 - 3.1 * Math.log10(hBS)) * (Math.log10(d) - 3) + 20 * Math.log10(fc)
    - (3.2 * Math.log10(11.75 * hMobile) ** 2 - 4.97);
  const pl = Math.max(los, nlos);
  return finite(pl) ? pl : null;
}

export function plHata(d2d, fMHz, hBS, hMobile, cls) {
  const c = getClass(cls);
  if (![d2d, fMHz, hBS, hMobile].every(finite) || !c || d2d < 1000 || d2d > 20000
      || fMHz < 150 || fMHz > 2000 || hBS < 30 || hBS > 200 || hMobile < 1 || hMobile > 10) return null;
  const lf = Math.log10(fMHz), cost = fMHz > 1500;
  const A = cost ? 46.3 : 69.55, B = cost ? 33.9 : 26.16;
  const a = (1.1 * lf - 0.7) * hMobile - (1.56 * lf - 0.8);
  let pl = A + B * lf - 13.82 * Math.log10(hBS) - a + (44.9 - 6.55 * Math.log10(hBS)) * Math.log10(d2d / 1000);
  if (c.name === 'dense' && cost) pl += 3;
  if (c.name === 'suburban') pl -= 2 * Math.log10(fMHz / 28) ** 2 + 5.4;
  if (c.name === 'rural') pl += -4.78 * lf ** 2 + 18.33 * lf - 40.94;
  return pl;
}

function rootRange(c, mapl, fc) {
  if (!finite(mapl)) return { radius: null, reason: 'invalid-mapl' };
  const pathLoss = c.model === 'UMa'
    ? (d) => plUma(d, fc, c.hBS, hUT)
    : (d) => plRma(d, fc, c.hBS, hUT, c.h, c.W);
  const a = pathLoss(macroscopicMin), b = pathLoss(macroscopicMax);
  if (a === null || b === null) return { radius: null, reason: 'invalid-path-loss' };
  if (a > mapl || b < mapl) {
    return { radius: null, reason: a > mapl ? 'range-below-bracket' : 'range-above-bracket' };
  }
  const radius = bisect((d) => pathLoss(d) - mapl, macroscopicMin, macroscopicMax);
  return { radius, reason: null };
}

export function siteArea(radius) {
  return finite(radius) && radius >= 0 ? 9 * Math.sqrt(3) / 8 * radius ** 2 : null;
}

/**
 * MATLAB lab3_layer coverage. Options rDL/rUL are targets in Mbps, while
 * output rDL/rUL are per-link radii in m. A link outside the prescribed
 * 10..10000 m root bracket has no numeric radius (see reasonDL/reasonUL).
 */
export function range(role, cls, opts = {}) {
  const L = getRole(role), c = getClass(cls);
  const blank = { role: L?.role ?? null, cls: c?.name ?? null, rDL: null, rUL: null, r: null, isd: null,
    maplDL: null, maplUL: null, marginDL: null, marginUL: null, nRB: null, nRBDL: null, nRBUL: null,
    density: null, limitingLink: null, extrapolatedDL: false, extrapolatedUL: false,
    budgetDL: null, budgetUL: null, feasible: false, reason: null, reasonDL: null, reasonUL: null };
  if (!L || !c || !opts || typeof opts !== 'object' || Array.isArray(opts)) {
    return { ...blank, reason: 'invalid-input' };
  }
  let { pEdge = L.pEdge, pHL = c.pHL, eta = L.eta, rDL: targetDL = L.rDL, rUL: targetUL = L.rUL } = opts;
  if (![pEdge, pHL, eta, targetDL, targetUL].every(finite)) return { ...blank, reason: 'invalid-input' };
  pEdge = clamp(pEdge, probabilityEpsilon, 1 - probabilityEpsilon);
  pHL = clamp(pHL, 0, 1);
  eta = clamp(eta, 0, 1);
  targetDL = Math.max(0, targetDL);
  targetUL = Math.max(0, targetUL);
  const dl = computeBudget(L, 'DL', targetDL, L.nRB, eta);
  const ul = sweepUL(L, targetUL, eta, 0.5);
  const marginDL = marginMix(L.fDL, pHL, c.sf, pEdge, c.indoor);
  const marginUL = marginMix(L.fUL, pHL, c.sf, pEdge, c.indoor);
  const maplDL = dl.feasible ? dl.hw - marginDL : null;
  const maplUL = ul.feasible ? ul.hw - marginUL : null;
  const rd = dl.feasible ? rootRange(c, maplDL, L.fDL) : { radius: null, reason: dl.reason };
  const ru = ul.feasible ? rootRange(c, maplUL, L.fUL) : { radius: null, reason: ul.reason };
  const feasible = rd.radius !== null && ru.radius !== null;
  const r = feasible ? Math.min(rd.radius, ru.radius) : null;
  return { ...blank, pEdge, pHL, eta, model: c.model, targetDL, targetUL,
    rDL: rd.radius, rUL: ru.radius, r, isd: feasible ? 1.5 * r : null,
    maplDL, maplUL, marginDL, marginUL, nRB: ul.bestRB, nRBUL: ul.bestRB, nRBDL: dl.nRB,
    limitingLink: feasible ? (rd.radius <= ru.radius ? 'DL' : 'UL') : null,
    density: feasible ? 1e6 / siteArea(r) : null,
    extrapolatedDL: rd.radius > calibratedMax, extrapolatedUL: ru.radius > calibratedMax,
    budgetDL: dl, budgetUL: ul.best, feasible, reason: rd.reason ?? ru.reason, reasonDL: rd.reason, reasonUL: ru.reason };
}

function peakNR(nRB, scs, layers, qm, frac, link) {
  return 1e-6 * layers * qm * (948 / 1024) * 12 * nRB * (14 * 1e3 * scs / 15) * (1 - overhead('NR', link)) * frac;
}

function peakLTE(nRB, layers, fdl, ful) {
  return [LTE_DL_TBS[nRB - 1] * layers * fdl / 1000, LTE_UL_TBS[nRB - 1] * ful / 1000];
}

/** Workbook peak rates in Mbps; distinct from edge rates or simulated capacity. */
export function peakRates(role) {
  const L = getRole(role);
  if (!L) return null;
  const layers = Math.min(L.nTx, L.nUErx);
  const [dl, ul] = L.tech === 'NR'
    ? [peakNR(L.nRB, L.scs, layers, 8, L.fdl, 'DL'), peakNR(L.nRB, L.scs, 1, 6, L.ful, 'UL')]
    : peakLTE(L.nRB, layers, L.fdl, L.ful);
  return { dl, ul };
}

/** Independently evaluate the deterministic subset of test_example.m in JS. */
export function runReferenceChecks() {
  const L = { ...getRole('C'), pattern: 'DDSUU', nRB: 133, pBS: 44 + 10 * Math.log10(50 / 20), nElem: 64 };
  const fc = 2.35;
  const { fdl, ful } = frameFractions(L);
  const dl = computeBudget(L, 'DL', 10, L.nRB, 0.5);
  const ul = sweepUL(L, 0.512, 0.5, 0.5).best;
  const cases = [];
  function check(name, actual, expected, tolerance) {
    // Keep scalar/vector shape visible to UI; use per-element absolute tolerance as in MATLAB.
    const actualValues = [actual].flat(), expectedValues = [expected].flat();
    const maxError = actualValues.length === expectedValues.length && actualValues.every(finite)
      ? Math.max(...actualValues.map((x, i) => Math.abs(x - expectedValues[i]))) : null;
    const pass = maxError !== null && maxError <= tolerance;
    cases.push({ name, actual, expected, tolerance, maxError, pass, status: pass ? 'pass' : 'fail' });
  }
  check('frame_fraction', [fdl, ful], REFERENCE.fractions.slice(), 0.001);
  check('bs_gain', bsGain(L.nElem), REFERENCE.gain, 0.01);
  check('overhead', [overhead('NR', 'DL'), overhead('NR', 'UL'), overhead('LTE', 'DL'), overhead('LTE', 'UL')],
    REFERENCE.overhead.slice(), 0.001);
  check('required_sinr', [requiredSINR(0.5, 'DL'), requiredSINR(0.5, 'UL'), requiredSINR(0.001, 'DL')],
    REFERENCE.sinr.slice(), 0.01);
  check('link_budget DL', [dl.se, dl.sinr, dl.hw], REFERENCE.dl.slice(), 0.01);
  check('ul_best_nrb', [ul.nRB, ul.sinr, ul.hw], REFERENCE.ul.slice(), 0.01);
  for (const model of ['low', 'high', 'car']) {
    const { mu, sigma } = o2iLoss(fc, model);
    check(`o2i_loss ${model}`, [mu, sigma], REFERENCE[model].slice(), 0.01);
  }
  check('pl_uma', [plUma(50, fc, 30), plUma(500, fc, 30)], REFERENCE.uma.slice(), 0.01);
  check('pl_rma', plRma(2000, 0.8, 35, hUT, 10, 20), REFERENCE.rma, 0.01);
  check('pl_hata', plHata(1000, 900, 30, hUT, 'urban'), REFERENCE.hata, 0.01);
  for (const [cls, pHL] of [['dense', 0.25], ['urban', 0.05], ['suburban', 0], ['rural', 0]]) {
    const c = getClass(cls);
    const [expectedMargin, expectedRadius] = REFERENCE[cls];
    const margin = marginMix(fc, pHL, c.sf, 0.80, c.indoor);
    check(`margin_mix ${cls}`, margin, expectedMargin, 0.01);
    // Stronger than the MATLAB case: use the JS hardware and margin, not the reference MAPL.
    check(`cell_range ${cls}`, rootRange(c, ul.hw - margin, fc).radius, expectedRadius, 0.5);
  }
  check('peak_rate_nr', [peakNR(133, 30, 4, 8, fdl, 'DL'), peakNR(133, 30, 1, 6, ful, 'UL')], REFERENCE.peakNR.slice(), 0.01);
  check('peak_rate_lte', peakLTE(100, 2, 1, 1), REFERENCE.peakLTE.slice(), 0.01);
  cases.push({ name: 'sim_dl', actual: null, expected: REFERENCE.mc, tolerance: REFERENCE.mc * REFERENCE.mcRelativeTolerance,
    maxError: null, pass: null, status: 'matlab-only', reason: 'Seeded Monte Carlo is not part of the browser port.' });
  const passed = cases.filter((c) => c.status === 'pass').length;
  const failed = cases.filter((c) => c.status === 'fail').length;
  const skipped = cases.length - passed - failed;
  return { label: 'Deterministic browser subset of test_example.m', passed, failed, skipped,
    total: cases.length, deterministic: passed + failed, cases };
}
