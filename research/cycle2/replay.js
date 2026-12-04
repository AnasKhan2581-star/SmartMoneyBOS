/*
 * Today's BTC Cycle (detector.js runCycle), replayed on the long daily histories, every trade printed.
 *   node research/cycle2/replay.js [coin] [1d|1w|1M] [binance]
 * The pot: cash and coin, all-in per program. A tranche of weight w buys w × the pot's value when the program
 * started; a SELL ZONE half sells half the coin; the exit sells the rest. 0.1% a fill. Marked on daily closes.
 */
'use strict';
const path = require('path');
const SMC = require(path.join(__dirname, '..', '..', 'detector.js'));
const D = require('./data.js');

function series(coin, tf, binanceOnly) {
  const d = D.long(coin, { binanceOnly });
  return tf === '1w' ? D.agg(d, 'w') : tf === '1M' ? D.agg(d, 'M') : d;
}
// the pot through a list of engine trades (fills / scale / exit), marked on the series' closes
function pot(c, trades, fee = 0.001) {
  let cash = 1, units = 0, peak = 1, dd = 0, inMkt = 0, ti = 0, cur = null, budget = 0;
  const ev = [];                                  // per-trade results
  for (let i = 0; i < c.length; i++) {
    // fills and exits that land on this candle, in order: stop/exit first if the trade ends here
    while (ti < trades.length && trades[ti].fills[0].idx === i && !cur) {
      cur = trades[ti]; budget = cash + units * c[i].close; cur._fi = 0; cur._scaled = false; cur._start = budget;
    }
    if (cur) {
      while (cur._fi < cur.fills.length && cur.fills[cur._fi].idx === i) {
        const f = cur.fills[cur._fi++], spend = Math.min(cash, f.w * budget);
        units += spend * (1 - fee) / f.px; cash -= spend;
      }
      if (cur.scale && !cur._scaled && cur.scale.idx === i) { const u = units * cur.scale.w; cash += u * cur.scale.px * (1 - fee); units -= u; cur._scaled = true; }
      if (cur.outcome !== 'open' && cur.exitIdx === i) {
        cash += units * cur.exitRest * (1 - fee); units = 0;
        ev.push({ t: cur, ret: cash / cur._start - 1 });
        cur = null; ti++;
      }
    }
    const v = cash + units * c[i].close;
    if (units > 0) inMkt++;
    if (v > peak) peak = v;
    dd = Math.min(dd, v / peak - 1);
  }
  if (cur) ev.push({ t: cur, ret: (cash + units * c[c.length - 1].close) / cur._start - 1, open: true });
  const last = cash + units * c[c.length - 1].close;
  return { mult: last, dd, inMkt: inMkt / c.length, ev };
}
function run(coin, tf, binanceOnly, rules) {
  const c = series(coin, tf, binanceOnly);
  const btcD = coin === 'btc' ? 'self' : D.long('btc', { binanceOnly });
  const res = SMC.detectAll(c, Object.assign({ strategy: 'cycle', longOnly: true, btcD }, rules || {}));
  return { c, res, p: pot(c, res.trades) };
}
module.exports = { series, pot, run };

if (require.main === module) {
  const coin = process.argv[2] || 'btc', tf = process.argv[3] || '1d', bo = process.argv.includes('binance');
  const { c, res, p } = run(coin, tf, bo);
  const day = (i) => new Date(c[i].time * 1000).toISOString().slice(0, 10);
  const yrs = (c[c.length - 1].time - c[0].time) / (365.25 * 86400);
  console.log(`${coin} ${tf}${bo ? ' (Binance only)' : ''}: ${day(0)} → ${day(c.length - 1)}, ${res.trades.length} trades; pot ×${p.mult.toFixed(2)} (CAGR ${((p.mult ** (1 / yrs) - 1) * 100).toFixed(1)}%), max DD ${(p.dd * 100).toFixed(0)}%, in market ${(p.inMkt * 100).toFixed(0)}%; holding ×${(c[c.length - 1].close / c[0].close).toFixed(1)}`);
  for (const e of p.ev) {
    const t = e.t, fills = t.fills.map((f) => `${(f.w * 100).toFixed(0)}% ${day(f.idx)} @${f.px.toPrecision(5)}`).join(' + ');
    console.log(`  ${fills} → ${t.scale ? `half ${day(t.scale.idx)} @${t.scale.px.toPrecision(5)}, ` : ''}${e.open ? 'OPEN' : `${t.targetPool} ${day(t.exitIdx)} @${t.exitRest.toPrecision(5)}`} · stop ${t.stop.toPrecision(5)} · pot ${(e.ret * 100).toFixed(1)}%`);
  }
  console.log('  advice now:', JSON.stringify({ mode: res.advice.mode, zone: res.advice.zone, mayer: res.advice.mayer, d200w: res.advice.d200w, wRSI: res.advice.wRSI, plan: res.advice.plan && { aLo: Math.round(res.advice.plan.aLo), bLo: Math.round(res.advice.plan.bLo), sl: Math.round(res.advice.plan.sl), fracNow: res.advice.plan.fracNow } }));
}
