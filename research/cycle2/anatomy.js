// BTC's cycles in numbers (daily closes): each bottom against the 200-week MA, each top's heat (price / 200-day MA)
// and timing against the halving, and when price first reached each value level after a top.
'use strict';
const D = require('./data.js');
const c = D.long('btc'), n = c.length, px = c.map((x) => x.close), day = (i) => new Date(c[i].time * 1000).toISOString().slice(0, 10);
const sma = (len) => { const o = new Array(n).fill(NaN); let s = 0; for (let i = 0; i < n; i++) { s += px[i]; if (i >= len) s -= px[i - len]; if (i >= len - 1) o[i] = s / len; } return o; };
const m200 = sma(200), m1400 = sma(1400), m280 = sma(280);
const HALV = ['2012-11-28', '2016-07-09', '2020-05-11', '2024-04-20'].map((d) => Date.parse(d + 'T00:00:00Z') / 1000);
const tops = [['2013-11-01', '2014-01-31'], ['2017-11-01', '2018-01-31'], ['2021-03-01', '2021-05-31'], ['2021-10-01', '2021-12-31'], ['2025-09-01', '2025-11-30']];
const bots = [['2014-12-01', '2015-09-30'], ['2018-11-01', '2019-02-28'], ['2020-03-01', '2020-04-30'], ['2022-05-01', '2023-01-31'], ['2026-01-01', '2026-12-31']];
const idx = (d) => c.findIndex((x) => x.time >= Date.parse(d + 'T00:00:00Z') / 1000);
console.log('TOPS (highest close in window): price, x 200-day MA (Mayer), months after the halving');
for (const [a, b] of tops) {
  let k = idx(a); for (let i = idx(a); i <= idx(b); i++) if (px[i] > px[k]) k = i;
  let mx = 0; for (let i = idx(a) - 120; i <= idx(b); i++) mx = Math.max(mx, px[i] / m200[i]);
  const h = HALV.filter((t) => t <= c[k].time).pop();
  console.log(`  ${day(k)} ${px[k].toFixed(0)}  Mayer at top ${(px[k] / m200[k]).toFixed(2)}, highest Mayer in the run ${mx.toFixed(2)}, ${((c[k].time - h) / (30.44 * 86400)).toFixed(1)} months after the halving`);
}
console.log('BOTTOMS (lowest close in window): price, x 200-week MA, x 200-day MA, days below the 200w MA in the window');
for (const [a, b] of bots) {
  let k = idx(a); for (let i = idx(a); i <= idx(b); i++) if (px[i] < px[k]) k = i;
  let below = 0, minR = 9; for (let i = idx(a); i <= idx(b); i++) { if (px[i] < m1400[i]) below++; minR = Math.min(minR, px[i] / m1400[i]); }
  console.log(`  ${day(k)} ${px[k].toFixed(0)}  x200w ${(px[k] / m1400[k]).toFixed(2)} (min in window ${minR.toFixed(2)}), x200d ${(px[k] / m200[k]).toFixed(2)}, ${below} days under the 200w`);
}
// the lowest close / 200w MA ever (2014-05 on), and the share of days under each level
let lo = 9, lk = 0; const lv = [1.1, 1.0, 0.9, 0.8, 0.7, 0.6];
const cnt = lv.map(() => 0); let tot = 0;
for (let i = 1400; i < n; i++) { const r = px[i] / m1400[i]; tot++; if (r < lo) { lo = r; lk = i; } lv.forEach((l, j) => { if (r < l) cnt[j]++; }); }
console.log(`lowest close vs the 200w MA since ${day(1399)}: ${lo.toFixed(2)} on ${day(lk)}; days under: ` + lv.map((l, j) => `${l}× ${cnt[j]}`).join(', ') + ` of ${tot}`);
// today
const K = n - 1;
console.log(`today ${day(K)}: ${px[K].toFixed(0)}, x200w ${(px[K] / m1400[K]).toFixed(3)} (200w ${m1400[K].toFixed(0)}), Mayer ${(px[K] / m200[K]).toFixed(2)}, 40w ${m280[K].toFixed(0)}, ATH close ${Math.max(...px).toFixed(0)}`);
