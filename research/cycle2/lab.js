/*
 * The BTC Cycle rewrite lab (Dec 2026, user request: "there is a mistake in the strategy … rewrite, backtest on
 * BTC, ETH, SOL and BNB on different timeframes, at most 5 versions, push it when the results are impeccable").
 * RESEARCH; the shipped rules are whatever detector.js runCycle holds.
 *
 *   node research/cycle2/lab.js parity            # detector.js runCycle == the lab, trade for trade: the Oct 2026 rules (V0g),
 *                                                 # the same on the calendar RSI (V0), the shipped rules (V5 BTC, V3 alts)
 *   node research/cycle2/lab.js run [coin] [tf]   # every version, the pot and its trades
 *   node research/cycle2/lab.js table             # every version × coin × timeframe → research/cache/cycle2/table.json
 *
 * The engine below is runCycle (detector.js, Oct 2026) with switches. All off = the Oct 2026 rules (V0g). `cal` reads the
 * weekly RSI on calendar weeks (detector.js cycleRsiCal), and every version but V0g has it. Shipped (detector.js DEFAULTS):
 * V5 on BTC, V3 on every other coin.
 *   hold       V1: a value-zone program is held through bear rallies. It switches to the trend exit (5 closes
 *              under 0.97 × the 40-week MA, and BTC's own bear signal for alts) only once BTC has closed above its
 *              all-time high from before the program (the new bull is confirmed) or the half has been sold in the
 *              SELL ZONE. Until then it exits only on its stop or a Pi-cycle top. The reserve still deploys on
 *              the 40-week reclaim.
 *   waitValue  V2: after a cycle top (a Pi-cycle top, a close in the SELL ZONE, or the exit of a position during
 *              which BTC made a new all-time high) no trend entry until BTC's value zone (≥ 2 of 3 value signs) has
 *              been seen again, or 12 months have passed since that top (bears have lasted about a year; without the
 *              time-out, a bull that never revisits value would be missed).
 *   deep       V3: no floor at 0.72 × the 200-week MA (tranche 2 buys on any recovery day under it); the program
 *              stop is 0.5 × the 200-week MA instead of 0.65 × (BTC's lowest close since 2014 is 0.66 ×), or −50%
 *              from the price without a 200-week MA (was −28%).
 *   follow     V4 (alts): the alt's program and trend entries happen on the days BTC's own engine (same switches)
 *              opens or adds, with the same weights; the alt sells when BTC's position closes, plus its own SELL
 *              ZONE half and its own stop (−50% from its average, or V3's 200-week stop when it has one).
 *   clock      V5: the halving clock. From 16 to 20 months after a halving (where the last three tops came:
 *              17.2, 17.9 and 17.5 months), half is sold on the first close 15% under the highest close of that
 *              window, if the half is still held and price is above the average entry.
 */
'use strict';
const path = require('path'), fs = require('fs');
const SMC = require(path.join(__dirname, '..', '..', 'detector.js'));
const D = require('./data.js');
const FEE = 0.001;
const HALVINGS = ['2012-11-28', '2016-07-09', '2020-05-11', '2024-04-20', '2028-04-15'].map((d) => Date.parse(d + 'T00:00:00Z') / 1000);
const MONTH = 30.4375 * 86400;

// ---------------------------------------------------------------- signals (detector.js cycleSignals, copied)
function signals(d, persistDays, cal) {
  const n = d.length, dt = SMC.barDt(d), bpd = 86400 / dt;
  const S = (days) => Math.max(2, Math.round(days * bpd));
  const closes = d.map((x) => x.close);
  const sma = (len) => { const out = new Array(n).fill(NaN); let s = 0; for (let i = 0; i < n; i++) { s += closes[i]; if (i >= len) s -= closes[i - len]; if (i >= len - 1) out[i] = s / len; } return out; };
  const maL = sma(S(200)), ma111 = sma(S(111)), ma350 = sma(S(350)), ma280 = sma(S(280)), ma1400 = sma(S(1400));
  const step = Math.max(1, S(7)), wRSI = new Array(n).fill(NaN);
  let g = 0, ls = 0, k = 0, lastR = NaN;
  const upd = (ch) => { g = (g * 13 + Math.max(ch, 0)) / 14; ls = (ls * 13 + Math.max(-ch, 0)) / 14; k++;
    if (k >= 14) lastR = 100 - 100 / (1 + (ls > 0 ? g / ls : 100)); };
  if (cal) {
    // `cal`: sampled on the calendar (RESULTS_cycle2_2026-12.md, "What was wrong" 5): each week's last candle (weeks start Monday 00:00 UTC), and
    // on weekly / monthly series every step-th week / month counted from 1970
    const wk = (t) => Math.floor((t / 86400 + 3) / 7), mo = (t) => { const x = new Date(t * 1000); return x.getUTCFullYear() * 12 + x.getUTCMonth(); };
    const sample = dt < 6 * 86400
      ? (i) => (i < n - 1 ? wk(d[i + 1].time) !== wk(d[i].time) : new Date(d[i].time * 1000).getUTCDay() === 0)
      : (i) => (dt < 27 * 86400 ? wk(d[i].time) : mo(d[i].time)) % step === 0;
    for (let i = 0, prev = -1; i < n; i++) {
      if (sample(i)) { if (prev >= 0) upd(closes[i] - closes[prev]); prev = i; }
      wRSI[i] = lastR;
    }
  } else for (let i = step; i < n; i += step) {
    upd(closes[i] - closes[i - step]);
    for (let j = i; j < Math.min(i + step, n); j++) wRSI[j] = lastR;
  }
  const swp = new Array(n).fill(false), h20 = new Array(n).fill(Infinity);
  const wA = S(120), wB = S(10), w20 = S(20);
  for (let i = wA + wB; i < n; i++) {
    let prior = Infinity;
    for (let j = i - wA; j < i - wB; j++) if (d[j].low < prior) prior = d[j].low;
    if (d[i].low < prior && d[i].close > prior) swp[i] = true;
  }
  for (let i = 1; i < n; i++) { let h = 0; for (let j = Math.max(0, i - w20); j < i; j++) if (d[j].high > h) h = d[j].high; h20[i] = h; }
  const ath = new Array(n); let mx = 0; for (let i = 0; i < n; i++) { mx = Math.max(mx, closes[i]); ath[i] = mx; }
  return { n, dt, closes, maL, ma111, ma350, ma280, ma1400, wRSI, swp, h20, ath, warm: S(200), persist: Math.max(1, S(persistDays)),
    zone: (i) => ((closes[i] < 1.1 * ma1400[i]) ? 1 : 0) + ((closes[i] / maL[i] < 0.8) ? 1 : 0) + ((wRSI[i] < 35) ? 1 : 0),
    pi: (i) => i > 0 && ma111[i] > 2 * ma350[i] && ma111[i - 1] <= 2 * ma350[i - 1] };
}

// BTC's state on each of this coin's candles, read at the last BTC candle closed by that candle's close
function btcAlign(days, Z, bd, BZ) {
  const B = { bull: [], zone2: [], riskOff: [], ma: [], px: [], ath: [], j: [] };
  let dn = 0; const dnAt = bd.map((x, j) => (dn = x.close < 0.97 * BZ.ma280[j] ? dn + 1 : 0));
  for (let k = 0, j = -1; k < days.length; k++) {
    while (j + 1 < bd.length && SMC_barEnd(bd[j + 1].time, BZ.dt) <= SMC_barEnd(days[k].time, Z.dt)) j++;
    B.j[k] = j;
    B.bull[k] = j >= 0 && bd[j].close > BZ.ma280[j];
    B.zone2[k] = j >= 0 && BZ.zone(j) >= 2;
    B.riskOff[k] = j >= 0 && dnAt[j] >= BZ.persist;
    B.ma[k] = j >= 0 ? BZ.ma280[j] : NaN; B.px[k] = j >= 0 ? bd[j].close : NaN; B.ath[k] = j >= 0 ? BZ.ath[j] : NaN;
  }
  return B;
}
const MONTH_S = 2629746;
function SMC_barEnd(t, dt) { if (dt !== MONTH_S) return t + dt; const d = new Date(t * 1000); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / 1000; }

// ---------------------------------------------------------------- the engine (runCycle's state machine + switches)
// days: the coin's candles (daily, weekly or monthly). o: switches. lead: BTC's own result (for `follow`, alts only).
function engine(days, o, ctx) {
  const Z = signals(days, 5, !!o.cal);
  const { closes: px, maL, ma280, ma1400, swp, h20, warm, persist, zone, pi, ath } = Z;
  const B = ctx.B, self = ctx.self;
  const scaleAt = 1.85;
  const stopMult = o.deep ? 0.5 : 0.65, noMaStop = o.deep ? 0.5 : 0.72, floor = o.deep ? 0 : 0.72;
  const progStop = (k) => (isFinite(ma1400[k]) ? stopMult * ma1400[k] : px[k] * noMaStop);
  // BTC's all-time high and value zone on this coin's candles (BTC itself: its own)
  const bAth = (k) => (self ? ath[k] : B ? B.ath[k] : NaN), bPx = (k) => (self ? px[k] : B ? B.px[k] : NaN);
  const bZone = (k) => (self ? zone(k) >= 2 : B ? B.zone2[k] : zone(k) >= 2);
  const out = [];
  let pos = null, up = 0, dn = 0, cool = false, mode = null, topSeen = false, topAt = -Infinity, winHi = 0, winId = -1;
  const markTop = (k) => { topSeen = true; topAt = days[k].time; };
  const fill = (k, w) => { pos.fills.push({ k, w, px: px[k] }); pos.inv += w / px[k]; pos.frac += w; pos.entry = pos.frac / pos.inv; };
  const close = (k, exitPx, why) => { out.push(Object.assign(pos, { exitK: k, exitPx, why })); if (o.waitValue && (why === 'PI-TOP' || pos.newAth)) markTop(k); pos = null; mode = null; };
  // `follow`: BTC's own trades on this coin's candles (opens, adds and closes by day)
  const lead = ctx.lead;
  for (let k = warm; k < days.length; k++) {
    const x = px[k];
    up = x > ma280[k] * 1.02 ? up + 1 : 0; dn = x < ma280[k] * 0.97 ? dn + 1 : 0;
    if (cool && x < ma280[k]) cool = false;
    if (o.waitValue) {
      if (bZone(k) || days[k].time - topAt > 365 * 86400) topSeen = false;
      if ((self && x >= scaleAt * maL[k]) || (!self && ctx.btcHot && ctx.btcHot[k])) markTop(k);
      if (pos && bPx(k) > pos.athAt) pos.newAth = true;
    }
    // the halving clock: the window [h + 16, h + 20 months]
    let inWin = false;
    if (o.clock) {
      const t = days[k].time, h = HALVINGS.filter((v) => v <= t).pop();
      if (h && t >= h + 16 * MONTH && t <= h + 20 * MONTH) { inWin = true; if (winId !== h) { winId = h; winHi = 0; } winHi = Math.max(winHi, x); }
    }
    const zoneB = x < 0.97 * ma1400[k], underB = floor > 0 && x < floor * ma1400[k];
    if (o.follow && lead) {                                            // the alt rides BTC's own positions
      const L = lead.byK[k];
      if (pos) {
        if (days[k].low <= pos.stop) { close(k, Math.min(days[k].open, pos.stop), 'STOP'); continue; }
        if (!pos.scale && x >= scaleAt * maL[k] && x >= pos.entry) pos.scale = { k, px: x, w: 0.5 };
        if (o.clock && inWin && !pos.scale && x <= 0.85 * winHi && x >= pos.entry) pos.scale = { k, px: x, w: 0.5, clock: true };
        if (L && L.add) for (const w of L.add) if (pos.frac < 1 - 1e-9) { fill(k, Math.min(w, 1 - pos.frac)); const s = isFinite(ma1400[k]) ? stopMult * ma1400[k] : pos.entry * 0.5; pos.stop = Math.min(pos.stop, s); }
        if (L && L.close) close(k, x, 'BTC-' + L.close);
      } else if (L && L.open) {
        const s = isFinite(ma1400[k]) && stopMult * ma1400[k] < x ? stopMult * ma1400[k] : x * 0.5;
        pos = { fills: [], inv: 0, frac: 0, entry: x, stop: s, k0: k, scale: null };
        fill(k, L.open);
        mode = 'FOLLOW';
      }
      continue;
    }
    if (pos) {
      if (pi(k)) { close(k, x, 'PI-TOP'); cool = true; continue; }
      if (o.clock && inWin && !pos.scale && x <= 0.85 * winHi && x >= pos.entry && mode !== 'ACCUM') pos.scale = { k, px: x, w: 0.5, clock: true };
      if (mode === 'ACCUM' || mode === 'HOLD') {
        if (days[k].low <= pos.stop) { close(k, Math.min(days[k].open, pos.stop), 'STOP'); continue; }
        if (mode === 'ACCUM') {
          if (!pos.t2 && zoneB && !underB && (swp[k] || x > px[k - 1])) {
            fill(k, 0.4); pos.t2 = true;
            const s = progStop(k); if (s < x) pos.stop = s;
          }
          if (x > ma280[k]) {
            if (pos.frac < 1) fill(k, 1 - pos.frac);
            mode = o.hold ? 'HOLD' : 'TREND';
          }
        }
        if (mode === 'HOLD') {
          // the bull is confirmed once BTC closes above its all-time high from before the program, or the half is sold
          if (!pos.scale && x >= scaleAt * maL[k] && x >= pos.entry) pos.scale = { k, px: x, w: 0.5 };
          if (pos.scale || bPx(k) > pos.athAt) { pos.matured = true; mode = 'TREND'; }
        }
      } else if (!pos.scale && x >= scaleAt * maL[k] && x >= pos.entry) { pos.scale = { k, px: x, w: 0.5 }; }
      else if (dn >= persist) close(k, x, 'TREND');
      else if (B && B.riskOff[k]) close(k, x, 'BTC-BEAR');
    } else if (zone(k) >= 2 && (swp[k] || x > h20[k]) && (!B || B.bull[k] || B.zone2[k])) {
      const stop = progStop(k);
      if ((isFinite(ma1400[k]) && underB) || stop >= x) continue;
      pos = { fills: [], inv: 0, frac: 0, entry: x, stop, k0: k, t2: zoneB, scale: null, athAt: bAth(k), matured: false };
      fill(k, zoneB ? 0.8 : 0.4);
      mode = 'ACCUM';
    } else if (!cool && !topSeen && up >= persist && (!B || B.bull[k])) {
      pos = { fills: [], inv: 0, frac: 0, entry: x, stop: ma280[k] * 0.97, k0: k, scale: null, athAt: bAth(k), matured: true };
      fill(k, 1);
      mode = 'TREND';
    }
  }
  if (pos) out.push(Object.assign(pos, { open: true }));
  return { trades: out, Z };
}

// BTC's trades as events on another coin's candles (for `follow`)
function leadEvents(btcRes, bd, days, Zdt) {
  const byK = {};
  const kOf = (j) => {                                     // the first coin candle whose close is at or after BTC's candle close
    const te = SMC_barEnd(bd[j].time, SMC.barDt(bd));
    for (let k = 0; k < days.length; k++) if (SMC_barEnd(days[k].time, Zdt) >= te) return k;
    return -1;
  };
  for (const t of btcRes.trades) {
    t.fills.forEach((f, i) => { const k = kOf(f.k); if (k < 0) return; byK[k] = byK[k] || {}; if (i === 0) byK[k].open = f.w; else (byK[k].add = byK[k].add || []).push(f.w); });
    if (!t.open) { const k = kOf(t.exitK); if (k >= 0) { byK[k] = byK[k] || {}; byK[k].close = t.why; } }
  }
  return { byK };
}

// ---------------------------------------------------------------- run one coin on one timeframe
// V0g is the Oct 2026 engine exactly as shipped, weekly RSI sampled every 7th candle from the first. Every version reads the
// RSI on calendar weeks (`cal`), V0 included, so each one differs from the one before by its own rules only.
const VERSIONS = {
  V0g: {},
  V0: { cal: true },
  V1: { cal: true, hold: true },
  V2: { cal: true, hold: true, waitValue: true },
  V3: { cal: true, hold: true, waitValue: true, deep: true },
  V4: { cal: true, hold: true, waitValue: true, deep: true, follow: true },
  V5: { cal: true, hold: true, waitValue: true, deep: true, follow: true, clock: true },
};
function series(coin, tf, opt = {}) {
  const d = D.long(coin, opt);
  return tf === '1w' ? D.agg(d, 'w') : tf === '1M' ? D.agg(d, 'M') : d;
}
function runOne(coin, tf, o, opt = {}) {
  const days = series(coin, tf, opt);
  const Zdt = SMC.barDt(days);
  if (coin === 'btc') return { days, res: engine(days, o, { self: true, B: null }) };
  const bd = series('btc', tf, opt);           // BTC on the same timeframe (as the app aligns BTC daily; see note in report)
  const bdD = D.long('btc', opt);              // BTC daily for the gate (the app passes BTC DAILY candles)
  const BZ = signals(bdD, 5, !!o.cal);
  const B = btcAlign(days, { dt: Zdt }, bdD, BZ);
  // BTC "hot" (a SELL ZONE close) on each of this coin's candles, for waitValue
  const hot = []; for (let k = 0; k < days.length; k++) { const j = B.j[k]; hot[k] = j >= 0 && BZ.closes[j] >= 1.85 * BZ.maL[j]; }
  let lead = null;
  if (o.follow) {
    const bres = engine(bdD, o, { self: true, B: null });
    lead = leadEvents(bres, bdD, days, Zdt);
  }
  return { days, res: engine(days, o, { self: false, B, btcHot: hot, lead }) };
}

// ---------------------------------------------------------------- the pot
function pot(days, trades, from = 0) {
  let cash = 1, units = 0, peak = 1, dd = 0, inMkt = 0, n = 0;
  const ev = [];
  const byK = {};
  for (const t of trades) {
    if (t.k0 < from) continue;
    t.fills.forEach((f) => { (byK[f.k] = byK[f.k] || []).push({ t, f }); });
  }
  let cur = null, budget = 0, start = 0;
  const tq = trades.filter((t) => t.k0 >= from);
  let ti = 0;
  for (let k = from; k < days.length; k++) {
    if (!cur && ti < tq.length && tq[ti].k0 === k) { cur = tq[ti]; budget = cash + units * days[k].close; start = budget; cur._scaled = false; }
    if (cur) {
      for (const f of cur.fills) if (f.k === k) { const spend = Math.min(cash, f.w * budget); units += spend * (1 - FEE) / f.px; cash -= spend; }
      if (cur.scale && !cur._scaled && cur.scale.k === k) { const u = units * cur.scale.w; cash += u * cur.scale.px * (1 - FEE); units -= u; cur._scaled = true; }
      if (!cur.open && cur.exitK === k) { cash += units * cur.exitPx * (1 - FEE); units = 0; ev.push({ t: cur, ret: cash / start - 1 }); cur = null; ti++; }
    }
    const v = cash + units * days[k].close;
    if (units > 0) inMkt++;
    n++;
    if (v > peak) peak = v;
    dd = Math.min(dd, v / peak - 1);
  }
  if (cur) ev.push({ t: cur, ret: (cash + units * days[days.length - 1].close) / start - 1, open: true });
  const mult = cash + units * days[days.length - 1].close;
  // buy & hold over the same span
  let bp = 0, bdd = 0;
  for (let k = from; k < days.length; k++) { bp = Math.max(bp, days[k].close); bdd = Math.min(bdd, days[k].close / bp - 1); }
  const yrs = (days[days.length - 1].time - days[from].time) / (365.25 * 86400);
  return { mult, dd, inMkt: inMkt / Math.max(1, n), ev, bh: days[days.length - 1].close / days[from].close, bhDD: bdd, yrs,
    cagr: mult ** (1 / yrs) - 1, bhCagr: (days[days.length - 1].close / days[from].close) ** (1 / yrs) - 1 };
}
// the evaluation start: the first candle on/after `date` (default: when the coin's 200-week MA first exists, BTC 2014-05)
function startIdx(days, date) { const t = Date.parse(date + 'T00:00:00Z') / 1000; const k = days.findIndex((x) => x.time >= t); return k < 0 ? 0 : k; }

module.exports = { engine, signals, runOne, pot, series, VERSIONS, startIdx, HALVINGS };

// ---------------------------------------------------------------- CLI
if (require.main === module) {
  const cmd = process.argv[2];
  if (cmd === 'parity') {
    // detector.js runCycle against the lab, trade for trade: the Oct 2026 rules (the four switches off) == V0, and the
    // shipped defaults == V5 on BTC / V3 on alts (the clock is BTC's; V4's `follow` was not shipped). Long history and
    // Binance-only history, daily / weekly / monthly; then 4h against 1d (the cycle is a daily system on 4h).
    const OLD = { cycleHold: false, cycleWait: false, cycleDeep: false, cycleClock: false, cycleRsiCal: false };
    const OLDCAL = { cycleHold: false, cycleWait: false, cycleDeep: false, cycleClock: false };
    const key = (t, kOf) => `${kOf(t.entryIdx)}|${t.fills.map((f) => kOf(f.idx) + ':' + f.w.toFixed(2)).join(',')}|${t.outcome === 'open' ? 'open' : kOf(t.exitIdx) + ':' + t.targetPool}|${t.scale ? kOf(t.scale.idx) + (t.scale.clock ? 'c' : '') : '-'}`;
    const keyLab = (t) => `${t.k0}|${t.fills.map((f) => f.k + ':' + f.w.toFixed(2)).join(',')}|${t.open ? 'open' : t.exitK + ':' + t.why}|${t.scale ? t.scale.k + (t.scale.clock ? 'c' : '') : '-'}`;
    let ok = 0, bad = 0;
    for (const bo of [false, true]) for (const coin of ['btc', 'eth', 'bnb', 'sol']) for (const tf of ['1d', '1w', '1M']) for (const [nm, params, ver] of [['old', OLD, 'V0g'], ['old+cal', OLDCAL, 'V0'], ['shipped', {}, coin === 'btc' ? 'V5' : 'V3']]) {
      const days = series(coin, tf, { binanceOnly: bo });
      const btcD = coin === 'btc' ? 'self' : D.long('btc', { binanceOnly: bo });
      const a = SMC.detectAll(days, Object.assign({ strategy: 'cycle', longOnly: true, btcD }, params)).trades.map((t) => key(t, (i) => i));
      const b = runOne(coin, tf, VERSIONS[ver], { binanceOnly: bo }).res.trades.map(keyLab);
      if (a.length === b.length && a.every((x, i) => x === b[i])) ok++;
      else { bad++; console.log('MISMATCH', bo ? 'binance' : 'long', coin, tf, nm, '\n engine', a.join('\n        '), '\n lab   ', b.join('\n        ')); }
    }
    // 4h (Binance 4h candles) vs 1d (Binance daily): the same trades, by UTC day
    for (const coin of ['btc', 'eth', 'bnb', 'sol']) {
      const sym = D.COINS[coin], h4 = D.bin(sym, '4h'), d1 = D.bin(sym, '1d');
      const btcD = coin === 'btc' ? 'self' : D.bin('BTCUSDT', '1d');
      const dayOf = (c) => (i) => Math.floor(c[i].time / 86400);
      const a = SMC.detectAll(h4, { strategy: 'cycle', longOnly: true, btcD }).trades.map((t) => key(t, dayOf(h4)));
      const b = SMC.detectAll(d1, { strategy: 'cycle', longOnly: true, btcD }).trades.map((t) => key(t, dayOf(d1)));
      // a STOP lands on the 4h bar that touched it; by day it is the same
      if (a.length === b.length && a.every((x, i) => x === b[i])) ok++;
      else { bad++; console.log('MISMATCH 4h vs 1d', coin, '\n 4h', a.join('\n    '), '\n 1d', b.join('\n    ')); }
    }
    console.log(`parity: ${ok} same, ${bad} different`);
  } else if (cmd === 'run') {
    const coin = process.argv[3] || 'btc', tf = process.argv[4] || '1d';
    for (const [v, o] of Object.entries(VERSIONS)) {
      const { days, res } = runOne(coin, tf, o);
      const from = startIdx(days, coin === 'btc' ? '2014-05-18' : '2010-01-01');
      const p = pot(days, res.trades, Math.max(from, res.Z.warm));
      const day = (k) => new Date(days[k].time * 1000).toISOString().slice(0, 10);
      console.log(`${v} ${coin} ${tf} from ${day(Math.max(from, res.Z.warm))}: ×${p.mult.toFixed(1)} (CAGR ${(p.cagr * 100).toFixed(1)}%) DD ${(p.dd * 100).toFixed(0)}% in mkt ${(p.inMkt * 100).toFixed(0)}% · hold ×${p.bh.toFixed(1)} DD ${(p.bhDD * 100).toFixed(0)}%`);
      if (process.argv.includes('trades')) for (const e of p.ev) {
        const t = e.t;
        console.log(`   ${t.fills.map((f) => `${(f.w * 100).toFixed(0)}% ${day(f.k)} @${f.px.toPrecision(5)}`).join(' + ')} → ${t.scale ? `half ${day(t.scale.k)} @${t.scale.px.toPrecision(5)}${t.scale.clock ? ' (clock)' : ''}, ` : ''}${e.open ? 'OPEN' : `${t.why} ${day(t.exitK)} @${t.exitPx.toPrecision(5)}`} · pot ${(e.ret * 100).toFixed(1)}%`);
      }
    }
  }
}

// ---------------------------------------------------------------- every version × coin × timeframe
function table() {
  const rows = [];
  for (const coin of ['btc', 'eth', 'bnb', 'sol']) for (const tf of ['1d', '1w', '1M']) for (const [v, o] of Object.entries(VERSIONS)) {
    const { days, res } = runOne(coin, tf, o);
    const from0 = coin === 'btc' ? startIdx(days, '2014-05-18') : res.Z.warm;
    for (const [win, from] of [['all', Math.max(from0, res.Z.warm)], ['2017-08', Math.max(startIdx(days, '2017-08-17'), res.Z.warm)]]) {
      const p = pot(days, res.trades, from);
      const tr = p.ev.length, closed = p.ev.filter((e) => !e.open), wins = closed.filter((e) => e.ret > 0).length;
      rows.push({ coin, tf, v, win, from: new Date(days[from].time * 1000).toISOString().slice(0, 10), mult: p.mult, cagr: p.cagr, dd: p.dd, inMkt: p.inMkt,
        trades: tr, wins, closed: closed.length, worst: Math.min(0, ...closed.map((e) => e.ret)), open: p.ev.filter((e) => e.open).map((e) => e.ret)[0] ?? null,
        bh: p.bh, bhDD: p.bhDD, bhCagr: p.bhCagr, yrs: p.yrs });
    }
  }
  fs.writeFileSync(path.join(D.DIR, 'table.json'), JSON.stringify(rows));
  return rows;
}
module.exports.table = table;
if (require.main === module && process.argv[2] === 'table') {
  const rows = table();
  for (const win of ['all', '2017-08']) {
    console.log(`\n== window: ${win === 'all' ? 'BTC from 2014-05-18, alts from their first possible trade' : 'from 2017-08-17 (the Binance era)'}`);
    console.log('coin tf   ' + Object.keys(VERSIONS).map((v) => v.padEnd(24)).join('') + 'hold');
    for (const coin of ['btc', 'eth', 'bnb', 'sol']) for (const tf of ['1d', '1w', '1M']) {
      const r = rows.filter((x) => x.coin === coin && x.tf === tf && x.win === win);
      if (!r.length) continue;
      console.log(`${coin.padEnd(4)} ${tf.padEnd(4)} ` + r.map((x) => `×${x.mult.toFixed(x.mult < 10 ? 2 : 0)} ${(x.dd * 100).toFixed(0)}% ${x.trades}t`.padEnd(24)).join('') + `×${r[0].bh.toFixed(r[0].bh < 10 ? 2 : 0)} ${(r[0].bhDD * 100).toFixed(0)}% (${r[0].from})`);
    }
  }
}
