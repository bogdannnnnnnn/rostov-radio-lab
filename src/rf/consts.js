// MATLAB lab3_role.m and morph_classes.m; frequencies in GHz, rates in Mbps,
// channel bandwidth in MHz, subcarrier spacing in kHz, heights/widths in m.
const LTE = { tech: 'LTE', duplex: 'FDD', scs: 15, nUErx: 2, pattern: '', slotFormat: null,
  thrMaxDL: 4.4, thrMaxUL: 2, pUE: 23, nfBS: 5, nfUE: 7, lossBS: 3, lossUE: 1 };

export const PASSPORTS = Object.freeze({
  A: Object.freeze({ ...LTE, band: 'B20', fDL: 0.806, fUL: 0.847, bw: 10, nRB: 50, nTx: 2, nElem: 16, rDL: 2, rUL: 0.256 }),
  B: Object.freeze({ ...LTE, band: 'B3', fDL: 1.8425, fUL: 1.7475, bw: 20, nRB: 100, nTx: 4, nElem: 32, rDL: 5, rUL: 0.512 }),
  C: Object.freeze({ ...LTE, tech: 'NR', duplex: 'TDD', band: 'n78', fDL: 3.5, fUL: 3.5, bw: 100, scs: 30,
    nRB: 273, nTx: 64, nElem: 192, nUErx: 4, pattern: 'DDDSU', slotFormat: 32,
    thrMaxDL: 7.4063, thrMaxUL: 5.5547, rDL: 25, rUL: 1 }),
});

export const CLASSES = Object.freeze({
  dense: Object.freeze({ name: 'dense', model: 'UMa', hBS: 25, h: null, W: null, indoor: true, sf: 6, pHL: 0.3 }),
  urban: Object.freeze({ name: 'urban', model: 'UMa', hBS: 30, h: null, W: null, indoor: true, sf: 6, pHL: 0.1 }),
  suburban: Object.freeze({ name: 'suburban', model: 'RMa', hBS: 35, h: 10, W: 20, indoor: true, sf: 8, pHL: 0 }),
  rural: Object.freeze({ name: 'rural', model: 'RMa', hBS: 40, h: 5, W: 20, indoor: false, sf: 8, pHL: 0 }),
});

// TS 36.213 Table 7.1.7.2.1-1 via lte_tbs.csv: I_TBS 26 (DL), 21 (UL).
// Columns are N_PRB = 1..110. These are transport block sizes in bits, not reference outputs.
export const LTE_DL_TBS = Object.freeze([
  712,1480,2216,2984,3752,4392,5160,5992,6712,7480,8248,8760,9528,10296,11064,11832,12576,13536,14112,14688,
  15264,16416,16992,17568,18336,19080,19848,20616,21384,22152,22920,23688,24496,25456,25456,26416,27376,28336,29296,29296,
  30576,30576,31704,32856,32856,34008,35160,35160,36696,36696,37888,37888,39232,40576,40576,40576,42368,42368,43816,43816,
  45352,45352,46888,46888,48936,48936,48936,51024,51024,52752,52752,52752,55056,55056,55056,55056,57336,57336,57336,59256,
  59256,59256,61664,61664,61664,63776,63776,63776,66592,66592,66592,68808,68808,68808,71112,71112,71112,73712,73712,75376,
  75376,75376,75376,75376,75376,75376,75376,75376,75376,75376,
]);
export const LTE_UL_TBS = Object.freeze([
  488,1000,1480,1992,2472,2984,3496,4008,4584,4968,5544,5992,6456,6968,7480,7992,8504,9144,9528,9912,
  10680,11064,11448,12216,12576,12960,13536,14112,14688,15264,15840,15840,16416,16992,17568,18336,18336,19080,19848,19848,
  20616,21384,21384,22152,22920,22920,23688,24496,24496,25456,25456,26416,26416,27376,27376,28336,28336,29296,29296,30576,
  30576,31704,31704,31704,32856,32856,34008,34008,35160,35160,35160,36696,36696,36696,37888,37888,39232,39232,39232,40576,
  40576,40576,42368,42368,42368,43816,43816,43816,45352,45352,45352,46888,46888,46888,46888,48936,48936,48936,48936,51024,
  51024,51024,51024,52752,52752,52752,52752,55056,55056,55056,
]);

// Expected values copied from the original ref_example.json solely for the
// in-browser self-check. They are never used by the engineering calculations.
export const REFERENCE = {
  fractions: [0.5428571428571428, 0.42857142857142855],
  gain: 23.051499783199063,
  overhead: [0.14, 0.08, 0.21428571428571427, 0.14285714285714285],
  sinr: [-1.0690575806721505, 1.3937974788522836, -10],
  dl: [0.4473648421338946, -1.6961613855540014, 158.9255198381297],
  ul: [20, -4.35476999296797, 143.82264485521455],
  low: [16.25992775649818, 4.4], high: [27.74434850890337, 6.5], car: [9, 5],
  uma: [89.74456279072051, 126.46463170690929],
  rma: 131.83500143756476, hata: 126.40328648085746,
  // UL margin (dB), radius (m)
  dense: [26.584808492926303, 289.8353269822686],
  urban: [23.243441721586997, 352.90945215515757],
  suburban: [23.944072499718086, 560.4878392376318],
  rural: [16.939838837865075, 1084.4954534006536],
  peakNR: [618.063768, 97.872705], peakLTE: [150.752, 51.024],
  mc: 8.65, mcRelativeTolerance: 0.05,
};
