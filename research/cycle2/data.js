/*
 * Data for the BTC Cycle rewrite (Dec 2026, user request). RESEARCH ONLY.
 *
 *   NODE_USE_ENV_PROXY=1 node research/cycle2/data.js fetch     # Binance 1d/4h/1w/1M + CoinMetrics daily prices
 *
 * Binance spot candles (BTC/ETH/SOL/BNB, every timeframe, to END) go to research/cache/cycle2/bin/<SYM>_<tf>.json.
 * The CoinMetrics community files (research/cache/cycle2/cm/<coin>.csv, github.com/coinmetrics/data, PriceUSD = the
 * close at 00:00 UTC that ends the day) reach back further: BTC to 2010, ETH to 2015. `long(coin)` joins them: CoinMetrics
 * days before Binance's first day, Binance's own daily candles from then on. A CoinMetrics day only has a close, so its
 * open is the previous close and its high/low the larger/smaller of the two: stops there are checked close to close.
 * `agg(days, 'w'|'M')` builds weeks (Monday, as Binance) and calendar months from those days.
 */
'use strict';
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const DIR = path.join(ROOT, 'research', 'cache', 'cycle2');
const END = Date.UTC(2026, 11, 4);                       // 2026-12-04 00:00 UTC: the last whole day is 3 Dec
const COINS = { btc: 'BTCUSDT', eth: 'ETHUSDT', sol: 'SOLUSDT', bnb: 'BNBUSDT' };
const TF_MS = { '4h': 144e5, '1d': 864e5, '1w': 6048e5, '1M': 2629746e3 };
const HOSTS = ['https://data-api.binance.vision', 'https://api.binance.com'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(qs) {
  let err;
  for (let a = 0; a < 6; a++) {
    if (a) await sleep(500 * 2 ** (a - 1));
    for (const h of HOSTS) {
      try {
        const r = await fetch(`${h}/api/v3/klines?${qs}`);
        if (r.status === 400) return null;
        if (!r.ok) { err = `HTTP ${r.status}`; continue; }
        return await r.json();
      } catch (e) { err = e.message; }
    }
  }
  throw new Error(err);
}
async function pull(sym, tf) {
  const f = path.join(DIR, 'bin', `${sym}_${tf}.json`);
  if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f)).length;
  let rows = [], start = 0;
  for (;;) {
    const k = await get(`symbol=${sym}&interval=${tf}&startTime=${start}&endTime=${END - 1}&limit=1000`);
    if (!k || !k.length) break;
    rows = rows.concat(k.map((x) => [x[0] / 1000, +x[1], +x[2], +x[3], +x[4], +x[5]]));
    start = k[k.length - 1][0] + 1;
    if (k.length < 1000) break;
  }
  rows = rows.filter((r) => r[0] * 1000 < END);
  fs.writeFileSync(f, JSON.stringify(rows));
  return rows.length;
}

const toC = (r) => ({ time: r[0], open: r[1], high: r[2], low: r[3], close: r[4], volume: r[5] });
function bin(sym, tf) {
  const f = path.join(DIR, 'bin', `${sym}_${tf}.json`);
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f)).map(toC) : null;
}
// CoinMetrics PriceUSD per day: [{time, close}]
function cm(coin) {
  const f = path.join(DIR, 'cm', `${coin}.csv`);
  if (!fs.existsSync(f)) return [];
  const lines = fs.readFileSync(f, 'utf8').split('\n'), head = lines[0].split(','), pi = head.indexOf('PriceUSD');
  const out = [];
  for (let i = 1; i < lines.length; i++) {
    const p = lines[i].split(','); if (p.length <= pi) continue;
    const v = parseFloat(p[pi]); if (!(v > 0)) continue;
    const t = Date.parse(p[0] + 'T00:00:00Z') / 1000;
    if (t * 1000 < END) out.push({ time: t, close: v });
  }
  return out;
}
// the long daily series: CoinMetrics before Binance's first day, Binance after. `from` (ms) cuts the start.
function long(coin, opt = {}) {
  const b = bin(COINS[coin], '1d') || [], c = opt.binanceOnly ? [] : cm(coin), out = [];
  const b0 = b.length ? b[0].time : Infinity;
  let prev = null;
  for (const d of c) {
    if (d.time >= b0) break;
    const o = prev === null ? d.close : prev;
    out.push({ time: d.time, open: o, high: Math.max(o, d.close), low: Math.min(o, d.close), close: d.close, volume: 0, cm: true });
    prev = d.close;
  }
  return out.concat(b);
}
// weeks (Monday 00:00 UTC, as Binance) or calendar months from daily candles
function agg(days, unit) {
  const key = (t) => {
    if (unit === 'M') { const d = new Date(t * 1000); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000; }
    const dow = (new Date(t * 1000).getUTCDay() + 6) % 7;          // Monday = 0
    return t - dow * 86400;
  };
  const out = [];
  for (const d of days) {
    const k = key(d.time), w = out[out.length - 1];
    if (!w || w.time !== k) out.push({ time: k, open: d.open, high: d.high, low: d.low, close: d.close, volume: d.volume || 0, cm: !!d.cm });
    else { if (d.high > w.high) w.high = d.high; if (d.low < w.low) w.low = d.low; w.close = d.close; w.volume += d.volume || 0; w.cm = w.cm && !!d.cm; }
  }
  return out;
}

module.exports = { long, bin, cm, agg, COINS, END, TF_MS, DIR };

if (require.main === module && process.argv[2] === 'fetch') {
  (async () => {
    fs.mkdirSync(path.join(DIR, 'bin'), { recursive: true });
    for (const sym of Object.values(COINS)) for (const tf of ['1d', '4h', '1w', '1M']) console.log(sym, tf, await pull(sym, tf));
    for (const c of Object.keys(COINS)) { const s = cm(c); console.log('coinmetrics', c, s.length, s.length ? new Date(s[0].time * 1000).toISOString().slice(0, 10) : '-'); }
  })();
}
