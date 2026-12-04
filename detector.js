/*
 * SMC BOS trend engine — single source of truth. Implements ALGORITHM.md.
 * Works in the browser (window.SMC) and Node (module.exports).
 *
 * Input candles: [{ time, open, high, low, close }, ...] ascending, time in UNIX seconds.
 *
 * MODEL (user's spec): one evolving structure walked chronologically from the first major low.
 *  - BULLISH: track a STRONG LOW. A close above the SuperSaiyyan high = BOS↑ (continuation) →
 *    the Strong Low TRAILS UP to the low of that new up-move. A close below the Strong Low =
 *    CHoCH↓ → the SuperSaiyyan HIGH becomes the STRONG HIGH and we flip bearish. BEARISH mirrors.
 *
 * TRADE PLAYBOOK (manipulation → displacement FVG → confirmation → tap):
 *  1. MANIPULATION — price sweeps a resting liquidity pool (SSL below lows for longs, BSL above
 *     highs for shorts) and reverses: the sweep extreme is the Strong Low / Strong High.
 *  2. DISPLACEMENT — the impulsive leg away from the sweep leaves a major FVG. That imbalance is
 *     the footprint of big players' resting orders: they couldn't fill everything at the extreme.
 *  3. CONFIRMATION — the leg closes through structure (BOS or CHoCH). Only now do we trust the
 *     move; a resting limit order goes INSIDE the displacement FVG (fibLevel deep, 0.5 = CE).
 *  4. TAP — the retrace into the FVG fills us. FIRST tap only: once mitigated, the orders are
 *     gone, so a tap that arrives while we're busy or against HTF bias just cancels the order.
 *     Orders also expire (poiHorizon bars) and die on any structure flip.
 *  Stop hides below the sweep wick (beyond the manipulated pool); target is the nearest UNSWEPT
 *  opposite pool that still pays ≥ minRR — the closest magnet, for the highest hit-rate that
 *  keeps positive expectancy. No pool ⇒ major-FVG target fallback; still short of minRR ⇒ skip.
 */
(function (root) {
  'use strict';

  const DEFAULTS = {
    strategy: 'cycle', // quant: 'cycle' = BTC halving playbook | 'tsmom' = CTA trend | 'donch' = turtle breakout
                     //        'liqbrk' = buy-side liquidity continuation (intraday-first)
                     // smc: 'regime' | 'fvg' | 'momo' | 'scalp' (kept for reference/experiments)
    cyclePersist: 5, // cycle: days beyond the 40w band before a trend entry/exit confirms
    cycleScale: 1.85, // cycle: sell HALF at the first close ≥ n × the 200-day MA (the chart's SELL ZONE), only
                     // at or above the entry. 0 = off. 209 coins: drawdown better on 188, worse on 1 (ALGORITHM.md).
    // cycle, Dec 2026 rewrite (ALGORITHM.md `cycle`, research/cycle2/). All five false = the Oct 2026 rules.
    cycleHold: true,  // a value-zone program is held through bear rallies: the 40-week exit applies only once BTC closes
                     // above its all-time high from before the program (or the half is sold); until then stop / Pi-cycle only
    cycleWait: true,  // after a cycle top, no trend entry until BTC's value zone is seen again or 12 months have passed
    cycleDeep: true,  // no 0.72 × 200w floor; the program stop is 0.5 × the 200-week MA (or −50% without one)
    cycleClock: true, // BTC only: from 16 to 20 months after a halving, sell half on a close 15% under that window's high
    cycleRsiCal: true, // the buy zone's weekly RSI is read on calendar weeks, so every window reads the same RSI on the same
                     // day (false = every 7th candle from the first one: how the Oct 2026 engine read it; see cycleSignals)
    goldMonths: 9,   // gold: efficiency-ratio window in CALENDAR MONTHS of monthly-average closes (ALGORITHM.md `gold`)
    goldER: 0.3,     // gold: buy at efficiency ≥ this with the n-month change up; sell under half of it or on a down change
    volTarget: 0.3,  // advisor sizing suggestion: annualized vol target / realized vol, capped at 1
    persist: 3,      // tsmom: entry signal must hold this many consecutive days (whipsaw filter)
    tsmomMa: 200,    // tsmom: long-term trend filter, close > SMA(n)
    tsmomLook: 90,   // tsmom: momentum lookback — n-day return must also be positive
    donchIn: 55,     // donch: entry = close above the n-day high (Turtle S2)
    donchOut: 20,    // donch: exit = close below the n-day low
    qStop: 2.0,      // tsmom/donch: initial stop ×ATR below entry (risk unit for R accounting)
    // --- liqbrk: buy-side liquidity continuation (intraday-first, works on any TF) ---
    lbBreak: 2,      // entry = close above the prior n-DAY high (the BSL pool being raided)
    lbExit: 1,       // trail exit = close below the prior n-day low
    lbTrend: 5,      // regime gate: only long while close > the n-day SMA
    lbStop: 4.0,     // initial stop = n × ATR of the TRADING timeframe (bar-native on purpose:
                     // ZEC ran $21→$750, so the stop must breathe with realized volatility)
    lbRelVol: 1.3,   // the breakout must trade ≥ this × its 1-day average volume
    lbMaBars: 149,   // entry gate: close > SMA(149 BARS of the selected chart TF). 0 = off.
    lbBrkExt: 1.0,   // entry gate: the close must clear the lbBreak high by ≥ n × ATR — a
                     // DECISIVE break, not a 1-tick one. 0 = off (pre-Sep-2026 behaviour).
                     // 10 symbols / 1h 2022-26: WR 30.2%→35.6%, PF 1.10→1.33, maxDD −78%→−52%.
                     // Plateau, monotone 0→1.0, WR up on 10/10 symbols. NOT ZEC-validated —
                     // see ALGORITHM.md. Revert = set lbBrkExt 0 and lbStop 3.0.
                     // BAR-NATIVE ON PURPOSE — the one exception to the day-denominated rule,
                     // because this is the "149 MA" a trader reads off the chart in front of
                     // them. So it is NOT the same signal across TFs: 149 bars is ~37h on 15m,
                     // ~25d on 4h, ~149d on 1d. Entries only; never exits a live position.
    // Oct 2026 (user-approved; research/RESULTS_liqbrk_2026-10.md §25, ALGORITHM.md):
    lbBtcMaDays: 50, // market gate: only enter while BTC closes above its n-DAY MA. 0 = off.
                     // Needs a BTC candle series in params.btc (any TF); without one the gate is
                     // open and the result says btcGate.missing — never silently pretends.
    lbLeadPump: 0,   // ...OR the coin itself is up ≥ this over the last 30 days (a "leader" gets through a
                     // weak-BTC gate). 0 = no rescue, the default since Nov 2026 (it was 0.5): a two-day pump
                     // made a coin a leader, so in weak markets the rule bought the top of pumps and those
                     // trades lost (research/stopcap/, ALGORITHM.md).
    // Nov 2026 (user-approved; research/stopcap/, ALGORITHM.md):
    lbMaxStop: 0.25, // entry gate: no entry when the initial stop would be further than this fraction under
                     // the entry (lbStop × ATR > lbMaxStop × close). 0 = off. The stop itself is unchanged;
                     // a signal over the limit is skipped, never bought with a tighter stop (that was
                     // measured too, and did not help).
    lbScaleR: 3,     // sell HALF at entry + n×R (R = entry − initial stop); the rest keeps the
                     // normal stop/trail. 0 = off. One trade record; exitPrice = weighted average.
    longOnly: false, // investment/spot mode: never short (structure is still tracked both ways)
    regimeExit: 'daily', // 'daily' = exit on base-TF CHoCH too (benched: best drawdown control) | 'weekly' = HTF flip only
    momoBosOnly: false, // momentum: true = continuation breaks only, skip CHoCH reversal entries
    eqTol: 0.5,      // equal highs/lows merge tolerance, ×ATR (0 = every pivot is its own pool)
    atrLen: 14,
    extMult: 4.0,    // major (external) swing sensitivity, × ATR — defines the structure
    intMult: 1.5,    // minor swing sensitivity (kept for reference dots)
    requireClose: true,
    unmitiLookback: 400,
    maxUnmitMarks: 40,
    fibLevel: 0.5,   // depth of the limit order inside the displacement FVG (0.5 = consequent encroachment)
    fvgMult: 0.5,    // a "major" FVG = gap height ≥ fvgMult × ATR
    poiHorizon: 200, // bars a resting order stays valid after confirmation (then orders are stale)
    discount: 1.0,   // entry must sit in this sweep-side fraction of the leg (1 = off; minRR already gates quality)
    htfMult: 1,      // higher-timeframe confluence multiplier (1 = off; ×7 on 1d = weekly context)
    htfExtMult: 0,   // structure sensitivity OF THE HTF walk, ×ATR (0 = same as extMult; lower = faster regime flips)
    reqSweep: true,  // require the manipulation: Strong Low must have swept an SSL pool (BSL for shorts)
    minRR: 1.5,      // a trade must pay at least this reward:risk or it is skipped
    useLiq: true,     // compute Coinglass-style estimated liquidation clusters (chart context)
    liqSweep: false,  // let liq bands validate the manipulation — benched WORSE (51.6% vs 66.7% WR), off by default
    liqTargets: false,// let liq bands serve as trade targets — benched worse (60.6% WR), off by default
  };

  // ---- helpers -------------------------------------------------------------
  function trueRange(c, i) {
    if (i === 0) return c[0].high - c[0].low;
    return Math.max(c[i].high - c[i].low, Math.abs(c[i].high - c[i - 1].close), Math.abs(c[i].low - c[i - 1].close));
  }
  function atr(c, len) {
    const out = new Array(c.length).fill(0);
    if (!c.length) return out;
    let sum = 0;
    for (let i = 0; i < c.length; i++) {
      const tr = trueRange(c, i);
      out[i] = i < len ? (sum += tr) / (i + 1) : (out[i - 1] * (len - 1) + tr) / len;
    }
    return out;
  }

  // ATR-filtered zigzag: a reversal is confirmed only when it exceeds mult×ATR.
  function detectPivots(c, mult, a) {
    const piv = [];
    if (c.length < 3) return piv;
    let trend = null, hi = { price: c[0].high, i: 0 }, lo = { price: c[0].low, i: 0 };
    for (let i = 1; i < c.length; i++) {
      const noise = mult * a[i];
      if (trend === null) {
        if (c[i].high > hi.price) hi = { price: c[i].high, i };
        if (c[i].low < lo.price) lo = { price: c[i].low, i };
        if (hi.price - c[i].low > noise) { trend = 'down'; piv.push({ kind: 'H', i: hi.i, price: hi.price }); lo = { price: c[i].low, i }; }
        else if (c[i].high - lo.price > noise) { trend = 'up'; piv.push({ kind: 'L', i: lo.i, price: lo.price }); hi = { price: c[i].high, i }; }
        continue;
      }
      if (trend === 'up') {
        if (c[i].high > hi.price) hi = { price: c[i].high, i };
        if (hi.price - c[i].low > noise) { piv.push({ kind: 'H', i: hi.i, price: hi.price }); trend = 'down'; lo = { price: c[i].low, i }; }
      } else {
        if (c[i].low < lo.price) lo = { price: c[i].low, i };
        if (c[i].high - lo.price > noise) { piv.push({ kind: 'L', i: lo.i, price: lo.price }); trend = 'up'; hi = { price: c[i].high, i }; }
      }
    }
    return piv;
  }

  function labelStructure(piv) {
    let lastH = null, lastL = null;
    return piv.map((p) => {
      let label = p.kind;
      if (p.kind === 'H') { label = lastH == null ? 'H' : (p.price > lastH ? 'HH' : 'LH'); lastH = p.price; }
      else { label = lastL == null ? 'L' : (p.price > lastL ? 'HL' : 'LL'); lastL = p.price; }
      return Object.assign({}, p, { label });
    });
  }

  // ---- FVG (3-candle imbalance) --------------------------------------------
  function detectFVG(c) {
    const out = [];
    for (let i = 1; i < c.length - 1; i++) {
      if (c[i - 1].high < c[i + 1].low) out.push({ i, type: 'bull', bottom: c[i - 1].high, top: c[i + 1].low });
      else if (c[i - 1].low > c[i + 1].high) out.push({ i, type: 'bear', top: c[i - 1].low, bottom: c[i + 1].high });
    }
    for (const g of out) {
      g.filled = false;
      for (let j = g.i + 2; j < c.length; j++) if (c[j].low <= g.top && c[j].high >= g.bottom) { g.filled = true; break; }
    }
    return out;
  }

  // ---- liquidity pools: BSL (above swing/equal highs) & SSL (below swing/equal lows) ----
  // Quant/SMC view: stops rest just beyond swing pivots; equal highs/lows = magnet pools. We
  // build them from price (Coinglass heatmaps mostly visualise these same clusters). A pool is
  // "swept" at the first later candle whose wick pierces it. eqTol = fraction of ATR for grouping
  // near-equal pivots into one pool (a stronger magnet).
  function detectLiquidity(c, piv, a, eqTol) {
    const pools = [];
    const mk = (side, pv) => {
      const tol = eqTol * a[pv.i];
      // merge into an existing same-side pool if within tol (equal highs/lows cluster) and the
      // level wasn't already raided between the two touches (a swept level is spent, not equal)
      const near = pools.find((q) => {
        if (q.side !== side || Math.abs(q.price - pv.price) > tol || pv.i <= q.i) return false;
        for (let j = q.i + 1; j < pv.i; j++) if (side === 'BSL' ? c[j].high > q.price + tol : c[j].low < q.price - tol) return false;
        return true;
      });
      if (near) { near.touches++; near.i = pv.i; near.price = (side === 'BSL') ? Math.max(near.price, pv.price) : Math.min(near.price, pv.price); return near; }
      const pool = { side, i: pv.i, price: pv.price, touches: 1, sweptIdx: -1 };
      pools.push(pool); return pool;
    };
    for (const pv of piv) mk(pv.kind === 'H' ? 'BSL' : 'SSL', pv);
    // mark sweeps (first later wick beyond the level)
    for (const q of pools) {
      q.weight = q.touches;
      for (let j = q.i + 1; j < c.length; j++) {
        if (q.side === 'BSL' ? c[j].high > q.price : c[j].low < q.price) { q.sweptIdx = j; break; }
      }
    }
    return pools;
  }

  // ---- estimated liquidation clusters (Coinglass-style heat) ----------------
  // Leveraged entries pile in at swing points and their forced exits sit a fixed fraction
  // away: a long opened at P dies at ~P×(1−1/L). We synthesize the bands a Coinglass heatmap
  // shows from pivots + volume: pivot HIGHS spawn long-liquidation levels BELOW price
  // (SSL-type magnets), pivot LOWS spawn short-liquidation levels ABOVE (BSL-type). Nearby
  // levels merge into one band; band weight = the volume that entered at the source pivots
  // (the chart encodes weight as heat — faint bands are visible but obviously weak).
  function detectLiqClusters(c, piv, a, p) {
    const tiers = [100, 50, 25];               // popular leverage tiers (10x sits too far to matter)
    const raw = [];
    for (const pv of piv) {
      let vol = 0;
      for (let j = Math.max(0, pv.i - 2); j <= Math.min(c.length - 1, pv.i + 2); j++) vol += (c[j].volume || 1);
      for (const L of tiers) {
        if (pv.kind === 'H') raw.push({ side: 'SSL', price: pv.price * (1 - 1 / L), i: pv.i, w: vol / tiers.length, lev: L });
        else raw.push({ side: 'BSL', price: pv.price * (1 + 1 / L), i: pv.i, w: vol / tiers.length, lev: L });
      }
    }
    raw.sort((x, y) => x.price - y.price);
    const out = [];
    for (const r of raw) {
      const tol = 0.25 * a[r.i];
      const near = out.find((q) => q.side === r.side && Math.abs(q.price - r.price) <= tol);
      if (near) { near.weight += r.w; near.touches++; near.i = Math.min(near.i, r.i); near.price = (near.price + r.price) / 2; }
      else out.push({ side: r.side, price: r.price, i: r.i, weight: r.w, touches: 1, sweptIdx: -1, liq: true, lev: r.lev });
    }
    for (const q of out) {
      for (let j = q.i + 1; j < c.length; j++) if (q.side === 'BSL' ? c[j].high > q.price : c[j].low < q.price) { q.sweptIdx = j; break; }
    }
    return out;
  }

  // ---- unmitigated candles (untouched even by wick), for display -----------
  function detectUnmitigated(c, p) {
    const start = Math.max(0, c.length - p.unmitiLookback);
    const res = [];
    for (let k = c.length - 1; k >= start; k--) {
      const hi = c[k].high, lo = c[k].low;
      let leftIdx = -1, leftAbove = false;
      for (let j = k + 1; j < c.length; j++) {
        if (c[j].low > hi) { leftIdx = j; leftAbove = true; break; }
        if (c[j].high < lo) { leftIdx = j; leftAbove = false; break; }
      }
      if (leftIdx === -1) continue;
      let mitigated = false;
      for (let j = leftIdx; j < c.length; j++) if (c[j].low <= hi && c[j].high >= lo) { mitigated = true; break; }
      if (!mitigated) {
        res.push({ i: k, high: hi, low: lo, bull: c[k].close >= c[k].open, side: leftAbove ? 'demand' : 'supply' });
        if (res.length >= p.maxUnmitMarks) break;
      }
    }
    return res.reverse();
  }

  // ---- trade target = the MAJOR FVG near the top of the SuperSaiyyan (fallback) ----
  // long: nearest major bullish FVG (formed by entry, unfilled, above entry) to the SS high;
  // short: mirror with bearish FVGs. Fallback = the SS extreme, then a 2R projection.
  function pickTarget(c, fvgs, p, a, dir, entry, entryIdx, ssPrice, stop) {
    if (dir === 'long') {
      const cands = fvgs.filter((g) => g.type === 'bull' && g.i <= entryIdx && (g.top - g.bottom) >= p.fvgMult * a[g.i] && g.bottom > entry);
      if (cands.length) {
        const below = cands.filter((g) => g.bottom <= ssPrice);        // major FVG near the SS top
        const pool = below.length ? below : cands;
        return Math.max.apply(null, pool.map((g) => g.bottom));
      }
      return ssPrice > entry ? ssPrice : entry + 2 * (entry - stop);
    }
    const cands = fvgs.filter((g) => g.type === 'bear' && g.i <= entryIdx && (g.top - g.bottom) >= p.fvgMult * a[g.i] && g.top < entry);
    if (cands.length) {
      const above = cands.filter((g) => g.top >= ssPrice);
      const pool = above.length ? above : cands;
      return Math.min.apply(null, pool.map((g) => g.top));
    }
    return ssPrice < entry ? ssPrice : entry - 2 * (stop - entry);
  }
  // Forward-simulate the trade to a real outcome (stop checked before target on a tie).
  function simTrade(c, entryIdx, dir, stop, target) {
    for (let j = entryIdx; j < c.length; j++) {
      if (dir === 'long') { if (c[j].low <= stop) return { outcome: 'loss', exitIdx: j }; if (c[j].high >= target) return { outcome: 'win', exitIdx: j }; }
      else { if (c[j].high >= stop) return { outcome: 'loss', exitIdx: j }; if (c[j].low <= target) return { outcome: 'win', exitIdx: j }; }
    }
    return { outcome: 'open', exitIdx: c.length - 1 };
  }

  // Seconds per candle, read from the first gap. A calendar month (28-31 days) counts as the average month, so a monthly
  // series reads the same day-counted lookbacks whichever month it starts in (Nov 2026, monthly in Compare).
  const MONTH_S = 2629746;
  // Bitcoin's halvings (the cycle's clock). The 2028 date is an ESTIMATE (block 1,050,000 at ~10-minute blocks): update it
  // when the halving happens. The halving clock reads the window 16–20 months after each one.
  const HALVINGS = ['2012-11-28', '2016-07-09', '2020-05-11', '2024-04-20', '2028-04-15'].map((d) => Date.parse(d + 'T00:00:00Z') / 1000);
  function barDt(c) {
    const dt = c.length > 1 ? Math.max(60, c[1].time - c[0].time) : 86400;
    return dt >= 27 * 86400 && dt <= 32 * 86400 ? MONTH_S : dt;
  }
  // when a candle that opened at t closes: a monthly candle on the 1st of the next month, any other one dt later
  function barEnd(t, dt) {
    if (dt !== MONTH_S) return t + dt;
    const d = new Date(t * 1000);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / 1000;
  }

  // ---- CYCLE: the BTC halving playbook (rebuilt Oct 2026) --------------------
  // research/cycle/RESULTS_cycle_2026-10.md, ALGORITHM.md. What changed and why:
  //  • a DAILY system on every chart: sub-daily candles are aggregated to UTC days, the playbook runs on
  //    those and the trades land on the chart's own bars — so 4h and 1d show the same trades. ("5 days under
  //    the 40w" used to be counted in bars: one 4h close back above reset it, and BTC 4h rode March 2020 for −49%.)
  //  • only fills that could happen: the stop is checked on the day's low BEFORE any same-day tranche buy,
  //    fills at the open when the day opens through it, and zone entries need price ≥ 0.72 × 200w (zone B's
  //    floor) so the stop is always under the price. The old code bought ADA at 0.3 × 200w with the stop
  //    ABOVE the price and "sold" at that stop next bar — 49 of 60 ADA 4h trades were impossible ($1k → $724M).
  //  • alts follow BTC's cycle (params.btcD = BTC daily candles; 'self' on BTC, where it is a no-op): zone
  //    entries need BTC in its buy zone or above its 40-week MA, trend entries need BTC above it, and a trend
  //    position exits when BTC has closed cyclePersist days under 0.97 × its 40-week MA.
  //  • half is sold at the first close ≥ cycleScale × the 200-day MA (the chart's SELL ZONE), in profit.
  // Dec 2026 rewrite (research/cycle2/, ALGORITHM.md; the switches below, all false = the Oct 2026 rules):
  //  • cycleHold: a value-zone program is held through bear rallies. The 40-week reclaim deploys the reserve but no longer
  //    hands the program to the trend exit; that waits for BTC to close above its all-time high from before the program
  //    (or the half sold). 2026's program was sold at 64.9k on the first 40-week break, with BTC deep in its value zone.
  //  • cycleWait: after a cycle top (Pi-cycle, a close in the SELL ZONE, or the exit of a position that saw a new all-time
  //    high), no trend entry until BTC's value zone shows again or 12 months pass: no more bear-rally trend buys.
  //  • cycleDeep: no floor at 0.72 × 200w (2015's bottom closed at 0.91 ×, 2022's at 0.66 ×, today 0.77 ×); the program
  //    stop is 0.5 × the 200-week MA instead of 0.65 ×, or −50% without one.
  //  • cycleClock (BTC): from 16 to 20 months after a halving (the last three tops: 17.2, 17.9, 17.5 months), half is sold
  //    on the first close 15% under that window's highest close, in profit. The SELL ZONE stopped firing (Mayer at the
  //    top 5.7 → 3.7 → 2.0 → 1.5 → 1.2): 2025's exit came at the 40-week break, 92.2k against a 124.7k top.
  //  • cycleRsiCal: the buy zone's weekly RSI is sampled on calendar weeks, not every 7th candle from the first one, so a
  //    window that slides a day (the bot's) reads the same history (cycleSignals).
  function dailyBars(c) {
    const out = [];
    for (let i = 0; i < c.length; i++) {
      const day = Math.floor(c[i].time / 86400) * 86400, d = out[out.length - 1];
      if (!d || d.time !== day) out.push({ time: day, open: c[i].open, high: c[i].high, low: c[i].low, close: c[i].close, first: i, last: i });
      else { if (c[i].high > d.high) d.high = c[i].high; if (c[i].low < d.low) d.low = c[i].low; d.close = c[i].close; d.last = i; }
    }
    return out;
  }
  // the playbook's signals on one series (day-denominated, so weekly bars work too)
  function cycleSignals(d, persistDays, cal) {
    const n = d.length, dt = barDt(d), bpd = 86400 / dt;
    const S = (days) => Math.max(2, Math.round(days * bpd));
    const closes = d.map((x) => x.close);
    const sma = (len) => {
      const out = new Array(n).fill(NaN); let s = 0;
      for (let i = 0; i < n; i++) { s += closes[i]; if (i >= len) s -= closes[i - len]; if (i >= len - 1) out[i] = s / len; }
      return out;
    };
    const maL = sma(S(200)), ma111 = sma(S(111)), ma350 = sma(S(350)), ma280 = sma(S(280)), ma1400 = sma(S(1400));
    const step = Math.max(1, S(7)), wRSI = new Array(n).fill(NaN);
    let g = 0, ls = 0, k = 0, lastR = NaN;
    const upd = (ch) => { g = (g * 13 + Math.max(ch, 0)) / 14; ls = (ls * 13 + Math.max(-ch, 0)) / 14; k++;
      if (k >= 14) lastR = 100 - 100 / (1 + (ls > 0 ? g / ls : 100)); };
    if (cal) {
      // The RSI is sampled on the CALENDAR (Dec 2026, p.cycleRsiCal): at each week's last candle (weeks start Monday 00:00
      // UTC, as Binance's), and on weekly / monthly series every `step`-th week / month counted from 1970. Counted from the
      // series' first candle instead, the sampled days moved with the window: the bot, reading the last 3,000 days, would
      // see BTC's open position change its entry date once a week (100 times in 400 days on BTC, 94 on BNB, under the Oct
      // 2026 rules; research/cycle2/RESULTS_cycle2_2026-12.md, "What was wrong" 5).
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
    // sweep-reclaim of the prior ~4-month low (excluding the last 10 days), and the prior 20-day high
    const swp = new Array(n).fill(false), h20 = new Array(n).fill(Infinity);
    const wA = S(120), wB = S(10), w20 = S(20);
    for (let i = wA + wB; i < n; i++) {
      let prior = Infinity;
      for (let j = i - wA; j < i - wB; j++) if (d[j].low < prior) prior = d[j].low;
      if (d[i].low < prior && d[i].close > prior) swp[i] = true;
    }
    for (let i = 1; i < n; i++) { let h = 0; for (let j = Math.max(0, i - w20); j < i; j++) if (d[j].high > h) h = d[j].high; h20[i] = h; }
    return { n, dt, closes, maL, ma111, ma350, ma280, ma1400, wRSI, swp, h20, warm: S(200), persist: Math.max(1, S(persistDays)),
      zone: (i) => ((closes[i] < 1.1 * ma1400[i]) ? 1 : 0) + ((closes[i] / maL[i] < 0.8) ? 1 : 0) + ((wRSI[i] < 35) ? 1 : 0),
      pi: (i) => i > 0 && ma111[i] > 2 * ma350[i] && ma111[i - 1] <= 2 * ma350[i - 1] };
  }
  function runCycle(c, p) {
    const n = c.length, dt0 = n > 1 ? Math.max(60, c[1].time - c[0].time) : 86400;
    const days = dt0 < 86400 ? dailyBars(c)
      : c.map((x, i) => ({ time: x.time, open: x.open, high: x.high, low: x.low, close: x.close, first: i, last: i }));
    const Z = cycleSignals(days, p.cyclePersist, !!p.cycleRsiCal);
    const { closes: px, maL, ma280, ma1400, swp, h20, warm, persist, zone, pi } = Z;
    // BTC's own cycle state, read at the last BTC candle CLOSED by each day's close (nothing leaks forward)
    let B = null;
    const btcSelf = p.btcD === 'self', src = Array.isArray(p.btcD) && p.btcD.length > 1 ? p.btcD : null;
    if (src) {
      const bd = (src[1].time - src[0].time) < 86400 ? dailyBars(src) : src, BZ = cycleSignals(bd, p.cyclePersist, !!p.cycleRsiCal);
      B = { bull: [], zone2: [], riskOff: [], ma: [], px: [], ath: [], hot: [] };
      let dn = 0, mx = 0;
      const dnAt = bd.map((x, j) => (dn = x.close < 0.97 * BZ.ma280[j] ? dn + 1 : 0));
      const athB = bd.map((x) => (mx = Math.max(mx, x.close)));      // BTC's all-time high close so far
      const hotAt = p.cycleScale > 0 ? p.cycleScale : 1.85;
      for (let k = 0, j = -1; k < days.length; k++) {
        while (j + 1 < bd.length && barEnd(bd[j + 1].time, BZ.dt) <= barEnd(days[k].time, Z.dt)) j++;
        B.bull[k] = j >= 0 && bd[j].close > BZ.ma280[j];
        B.zone2[k] = j >= 0 && BZ.zone(j) >= 2;
        B.riskOff[k] = j >= 0 && dnAt[j] >= BZ.persist;
        B.ma[k] = j >= 0 ? BZ.ma280[j] : NaN; B.px[k] = j >= 0 ? bd[j].close : NaN;
        B.ath[k] = j >= 0 ? athB[j] : NaN; B.hot[k] = j >= 0 && bd[j].close >= hotAt * BZ.maL[j];   // a close in BTC's SELL ZONE
      }
    }
    const scaleAt = p.cycleScale > 0 ? p.cycleScale : 0;
    // Dec 2026 rewrite (ALGORITHM.md `cycle`, research/cycle2/): four switches, plus cycleRsiCal in cycleSignals; all five
    // false replays the Oct 2026 rules.
    const hold = !!p.cycleHold, wait = !!p.cycleWait, deep = !!p.cycleDeep, clock = !!p.cycleClock && btcSelf;   // the clock is BTC's
    const stopMult = deep ? 0.5 : 0.65, floor = deep ? 0 : 0.72;
    const progStop = (k) => (isFinite(ma1400[k]) ? stopMult * ma1400[k] : px[k] * (deep ? 0.5 : 0.72));   // no 200w yet → −50% (was −28%)
    // BTC's view, on this coin's days: BTC itself (or a coin with no BTC series) reads its own closes
    const athOwn = []; { let m = 0; for (let k = 0; k < days.length; k++) athOwn[k] = m = Math.max(m, px[k]); }
    const bAth = (k) => (B ? B.ath[k] : athOwn[k]), bPx = (k) => (B ? B.px[k] : px[k]);
    const bZone = (k) => (B ? B.zone2[k] : zone(k) >= 2);
    const hotAt = scaleAt || 1.85, bHot = (k) => (B ? B.hot[k] : px[k] >= hotAt * maL[k]);
    const MONTH = 30.4375 * 86400, halvingOf = (t) => HALVINGS.filter((h) => h <= t).pop();
    const out = [];
    let pos = null, up = 0, dn = 0, cool = false, mode = null;
    let topSeen = false, topAt = -Infinity, winHi = 0, winId = -1;      // cycleWait: the last top; cycleClock: its window
    const markTop = (k) => { topSeen = true; topAt = days[k].time; };
    const fill = (k, w) => { pos.fills.push({ k, w, px: px[k] }); pos.inv += w / px[k]; pos.frac += w; pos.entry = pos.frac / pos.inv; };
    const close = (k, exitPx, why) => {
      out.push(Object.assign(pos, { exitK: k, exitPx, why }));
      if (wait && (why === 'PI-TOP' || pos.newAth)) markTop(k);    // a Pi-cycle top, or a position that saw a new all-time high
      pos = null; mode = null;
    };
    for (let k = warm; k < days.length; k++) {
      const x = px[k];
      up = x > ma280[k] * 1.02 ? up + 1 : 0; dn = x < ma280[k] * 0.97 ? dn + 1 : 0;
      if (cool && x < ma280[k]) cool = false;                       // the top has played out → normal rules
      if (wait) {
        // a top blocks trend entries until BTC's value zone shows again, or for 12 months (bears have lasted about a year)
        if (bZone(k) || days[k].time - topAt > 365 * 86400) topSeen = false;
        if (bHot(k)) markTop(k);                                    // a close in (BTC's) SELL ZONE
        if (pos && bPx(k) > pos.athAt) pos.newAth = true;
      }
      // the halving clock (BTC): the window 16–20 months after a halving, and its highest close so far
      let inWin = false;
      if (clock) {
        const t = days[k].time, h = halvingOf(t);
        if (h && t >= h + 16 * MONTH && t <= h + 20 * MONTH) { inWin = true; if (winId !== h) { winId = h; winHi = 0; } winHi = Math.max(winHi, x); }
      }
      const zoneB = x < 0.97 * ma1400[k], underB = floor > 0 && x < floor * ma1400[k];
      if (pos) {
        if (pi(k)) { close(k, x, 'PI-TOP'); cool = true; continue; }
        if (clock && inWin && !pos.scale && x <= 0.85 * winHi && x >= pos.entry && mode !== 'ACCUM') pos.scale = { k, px: x, w: 0.5, clock: true };
        if (mode === 'ACCUM' || mode === 'HOLD') {
          // ZONE A = 200w → ×1.1, ZONE B = under the 200w: the program is 40% at A, 40% on a zone-B recovery day, the rest
          // on the 40-week reclaim (bullish completion: whatever has not filled deploys there). Entry = equal-dollar
          // (harmonic) average. The stop is checked on the day's low before any buy.
          if (days[k].low <= pos.stop) { close(k, Math.min(days[k].open, pos.stop), 'STOP'); continue; }
          if (mode === 'ACCUM') {
            if (!pos.t2 && zoneB && !underB && (swp[k] || x > px[k - 1])) {
              fill(k, 0.4); pos.t2 = true;
              const s = progStop(k); if (s < x) pos.stop = s;
            }
            if (x > ma280[k]) { if (pos.frac < 1) fill(k, 1 - pos.frac); mode = hold ? 'HOLD' : 'TREND'; }
          }
          if (mode === 'HOLD') {
            // held through bear rallies; the new bull is confirmed once BTC closes above its all-time high from before the
            // program, or the half is sold in the SELL ZONE: then the trend exit takes over
            if (scaleAt && !pos.scale && x >= scaleAt * maL[k] && x >= pos.entry) pos.scale = { k, px: x, w: 0.5 };
            if (pos.scale || bPx(k) > pos.athAt) mode = 'TREND';
          }
        } else if (scaleAt && !pos.scale && x >= scaleAt * maL[k] && x >= pos.entry) pos.scale = { k, px: x, w: 0.5 };
        else if (dn >= persist) close(k, x, 'TREND');
        else if (B && B.riskOff[k]) close(k, x, 'BTC-BEAR');
      } else if (zone(k) >= 2 && (swp[k] || x > h20[k]) && (!B || B.bull[k] || B.zone2[k])) {
        // BUY ZONE = ≥2 of {price < 1.1 × 200w, Mayer < 0.8, weekly RSI < 35} + a sweep-reclaim or 20-day breakout
        const stop = progStop(k);
        if ((isFinite(ma1400[k]) && underB) || stop >= x) continue;   // (Oct 2026 rules) under zone B's floor: wait
        pos = { fills: [], inv: 0, frac: 0, entry: x, stop, k0: k, t2: zoneB, scale: null, athAt: bAth(k) };
        fill(k, zoneB ? 0.8 : 0.4);                                    // straight into the deep zone = A + B at once
        mode = 'ACCUM';
      } else if (!cool && !topSeen && up >= persist && (!B || B.bull[k])) {
        pos = { fills: [], inv: 0, frac: 0, entry: x, stop: ma280[k] * 0.97, k0: k, scale: null, athAt: bAth(k) };
        fill(k, 1);
        mode = 'TREND';
      }
    }
    // back onto the chart's bars: a fill or close lands on the bar that closes its day; a stop on the bar that touched it
    const K = days.length - 1;
    const rec = (t, open) => {
      let exitIdx = open ? n - 1 : days[t.exitK].last, rest = open ? c[n - 1].close : t.exitPx;
      if (!open && t.why === 'STOP') {
        for (let j = days[t.exitK].first; j <= days[t.exitK].last; j++) if (c[j].low <= t.stop) { exitIdx = j; rest = Math.min(c[j].open, t.stop); break; }
      }
      const scale = t.scale ? { idx: days[t.scale.k].last, px: t.scale.px, w: t.scale.w, ...(t.scale.clock ? { clock: true } : {}) } : null;
      const exit = scale ? scale.w * scale.px + (1 - scale.w) * rest : rest;
      const risk0 = t.entry - t.stop, rMult = risk0 > 0 ? (exit - t.entry) / risk0 : exit / t.entry - 1;
      const live = scaleAt ? scaleAt * maL[K] : null;
      return { dir: 'long', poiIdx: days[t.k0].last, fvgIdx: -1, zoneLow: t.stop, zoneTop: t.entry, sweepIdx: -1,
        targetPool: open ? 'OPEN' : t.why, entry: t.entry, stop: t.stop, target: exit, exitPrice: exit,
        tp: open ? (scale ? null : live) : null, entryIdx: days[t.k0].last, exitIdx,
        outcome: open ? 'open' : (rMult >= 0 ? 'win' : 'loss'), frac: t.frac, rr: +rMult.toFixed(2), rMult: +rMult.toFixed(4),
        scale, exitRest: rest, fills: t.fills.map((f) => ({ idx: days[f.k].last, w: f.w, px: f.px })),
        ...(open ? { remain: scale ? 1 - scale.w : 1, scaleTarget: live } : {}) };
    };
    const trades = out.map((t) => rec(t, false));
    if (pos) trades.push(rec(pos, true));
    // drawing lines on the chart's own bars, and the advisor read at the last (possibly forming) day
    const lines = { zLo: new Array(n).fill(NaN), trend: new Array(n).fill(NaN), ma200: new Array(n).fill(NaN) };
    days.forEach((d, k) => { for (let i = d.first; i <= d.last; i++) { lines.zLo[i] = ma1400[k]; lines.trend[i] = ma280[k]; lines.ma200[i] = maL[k]; } });
    const x = px[K];
    const adv = { mayer: +(x / maL[K]).toFixed(2), d200w: +((x / ma1400[K] - 1) * 100).toFixed(1),
      wRSI: +(Z.wRSI[K] || 0).toFixed(0), zone: zone(K), piRatio: +(Z.ma111[K] / (2 * Z.ma350[K])).toFixed(2),
      mode, cooldown: cool,
      // the live deployment schedule (institutional ladder), all prices as of the last close. Zone B runs from the 200w
      // down to the stop (the Oct 2026 rules had a floor at 0.72 × 200w); `sl` is the open program's own stop, else
      // today's level for a new one. `holdUntil`: in HOLD, BTC's all-time high close that confirms the new bull.
      plan: { aLo: ma1400[K], aHi: 1.1 * ma1400[K], bLo: (floor || stopMult) * ma1400[K], bHi: ma1400[K],
        reserveTrig: ma280[K] * 1.02, sl: pos && (mode === 'ACCUM' || mode === 'HOLD') ? pos.stop : stopMult * ma1400[K],
        tpLo: scaleAt ? scaleAt * maL[K] : 1.85 * maL[K], tpHi: 2.4 * maL[K],
        alloc: [40, 40, 20], fracNow: pos ? pos.frac : 0, avgNow: pos ? pos.entry : null, scaled: !!(pos && pos.scale),
        trendLine: ma280[K], scaleAt, deep, floor, stopMult, hold,
        holdUntil: pos && mode === 'HOLD' ? pos.athAt : null },
      // cycleWait: a top blocks trend entries until BTC's value zone shows again or this date (seconds)
      top: wait && topSeen ? { at: topAt, until: topAt + 365 * 86400 } : null,
      // cycleClock (BTC): the halving window now or next, and while inside it the line a close must stay above
      clock: clock ? (() => {
        const t = days[K].time, h = halvingOf(t), cur = h && t <= h + 20 * MONTH ? h : HALVINGS.find((v) => v > t);
        if (!cur) return null;
        const from = cur + 16 * MONTH, to = cur + 20 * MONTH, active = t >= from && t <= to;
        return { halving: cur, from, to, active, hi: active ? winHi : null, line: active ? 0.85 * winHi : null };
      })() : null,
      btc: btcSelf ? { self: true } : B ? { bull: B.bull[K], zone2: B.zone2[K], riskOff: B.riskOff[K] } : { missing: true } };
    // NEXT ENTRY (the Portfolio's radar; same shape as runQuant's advice.next): in the buy zone (≥ 2 of the 3 value signs,
    // not under zone B, BTC bull or in its own zone) a close above the 20-day high starts the tranche program; otherwise
    // the trend entry needs `persist` daily closes in a row above 1.02 × the 40-week MA, BTC above its own 40-week MA
    // for alts, and no Pi-cycle cooldown. null while a position opened on an earlier day is held.
    adv.next = null;
    if (!pos || pos.k0 === K) {
      const pct = (t) => (isFinite(t) && x > 0) ? +((t / x - 1) * 100).toFixed(2) : null, entered = !!pos;
      const zK = zone(K), btcZ = !B || B.bull[K] || B.zone2[K], under = floor > 0 && isFinite(ma1400[K]) && x < floor * ma1400[K];
      if (zK >= 2 && btcZ && !under) {
        adv.next = { path: 'zone', trig: h20[K], gap: pct(h20[K]), run: 0, need: 1, unit: 'day', blocked: [], entered, zone: zK,
          conds: [{ name: `In the buy zone (${zK} of 3 value signs)`, ok: true },
                  { name: Z.dt >= 27 * 86400 ? 'Close above the 2-month high, or a sweep and reclaim of the 4-month low'   // 20 days = 2 months there
                      : 'Close above the 20-day high, or a sweep and reclaim of the 4-month low', ok: x > h20[K] || !!swp[K] }] };
      } else {
        const T = 1.02 * ma280[K], blocked = [];
        if (cool) blocked.push({ why: 'cool' });
        if (B && !B.bull[K]) blocked.push({ why: 'btcCycle', btcGap: isFinite(B.ma[K] / B.px[K]) ? +((B.ma[K] / B.px[K] - 1) * 100).toFixed(2) : null });
        if (wait && topSeen) blocked.push({ why: 'top', until: topAt + 365 * 86400 });
        adv.next = { path: 'trend', trig: T, gap: pct(T), run: up, need: persist, unit: 'day', blocked, entered, zone: zK,
          conds: [{ name: 'Close above 1.02 × the 40-week MA', ok: x > T },
                  { name: Z.dt >= 6 * 86400 ? `${persist} ${Z.dt >= 27 * 86400 ? 'monthly' : 'weekly'} closes in a row above it` : `${p.cyclePersist} daily closes in a row above it`, ok: up >= persist },
                  ...(B ? [{ name: 'BTC above its own 40-week MA', ok: !!B.bull[K] }] : []),
                  ...(cool ? [{ name: 'Pi-cycle top cooldown over (a close under the 40-week MA)', ok: false }] : []),
                  ...(wait && topSeen ? [{ name: `After the cycle top: BTC back in its value zone, or 12 months on (${new Date((topAt + 365 * 86400) * 1000).toISOString().slice(0, 10)})`, ok: false }] : [])] };
      }
    }
    return { trades, lines, adv };
  }

  // ---- GOLD: the clean-trend system, long term (Nov 2026) ---------------------------------------------
  // ALGORITHM.md "`gold`", research/gold/RESULTS_gold_2026-11.md. Built for XAUUSD (spot gold; the app reads its daily
  // candles from data/xauusd_1d.csv); PAXGUSDT (one token = one ounce) works too.
  // Every UTC calendar month gets the AVERAGE of its daily closes. A month counts once a later month has started (the
  // running month never decides; so in a date range that ends on a month's last day, that month is never decided),
  // and a first month the data joins midway is dropped. Kaufman's efficiency ratio over goldMonths months,
  // ER = |A[m] − A[m−n]| ÷ Σ|A[k] − A[k−1]|, is the share of all that movement that went somewhere: a straight rise
  // scores near 1, the same rise through big swings near 0. IN when the n-month change is up AND ER ≥ goldER; OUT when
  // the change turns down OR ER falls under goldER ÷ 2. Decided at each month's end and filled at its last daily
  // close, so 4h and 1d show the same trades. No stop: the monthly exit is the risk control, and `stop` carries the
  // EXIT LINE instead (the average n months back, which the month's average must stay above).
  // 1975-2026 on World Bank monthly averages: +7.1%/yr vs +6.2% holding, max drawdown −24% vs −62%. On XAUUSD's daily
  // candles 2003-26 it made less than holding (×5.6 vs ×11.4, daily drawdown −31% vs −45%), and on PAXG 2020-26 too
  // (×1.40 vs ×2.00): it sidesteps gold's long bears, it does not beat a bull.
  function runGold(c, p) {
    const n = c.length, N = Math.max(2, Math.round(p.goldMonths || 9)), E = p.goldER > 0 ? p.goldER : 0.3;
    const dt0 = n > 1 ? Math.max(60, c[1].time - c[0].time) : 86400;
    // A weekly or monthly chart still decides on DAILY closes when the caller passes them (p.goldDaily: the app's
    // XAUUSD daily file, cut to the chart's span). Each day lands on the chart bar that holds it, so 1d, 1w and 1M
    // show the same trades. Without them a coarse chart falls back to its own bars' closes.
    const daily = dt0 > 86400 && Array.isArray(p.goldDaily) && p.goldDaily.length > 1 ? p.goldDaily : null;
    let days;
    if (daily) {
      days = [];
      for (let k = 0, i = 0; k < daily.length; k++) {
        if (daily[k].time < c[0].time) continue;
        while (i + 1 < n && c[i + 1].time <= daily[k].time) i++;
        days.push({ time: daily[k].time, close: daily[k].close, first: i, last: i });
      }
    } else days = dt0 < 86400 ? dailyBars(c) : c.map((x, i) => ({ time: x.time, close: x.close, first: i, last: i }));
    const ymOf = (t) => { const d = new Date(t * 1000); return d.getUTCFullYear() * 12 + d.getUTCMonth(); };
    // Is the first month whole? A coin trades every day, so only if the data starts on the 1st. Spot gold has no
    // weekend candles, and 1 Jan is a holiday, so there it is whole if at most one weekday is missing before the first
    // candle (XAUUSD's file starts on Thu 2 Jan 2003).
    const wd = (t) => new Date(t * 1000).getUTCDay();
    const weekdaysOnly = days.length > 20 && !days.slice(0, 40).some((d) => wd(d.time) === 0 || wd(d.time) === 6);
    const startsMonth = (t) => {
      const d = new Date(t * 1000); if (d.getUTCDate() === 1) return true; if (!weekdaysOnly) return false;
      let miss = 0;
      for (let x = 1; x < d.getUTCDate(); x++) { const w = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), x)).getUTCDay(); if (w !== 0 && w !== 6) miss++; }
      return miss <= 1;
    };
    const M = [];                                   // calendar months of daily closes
    for (let k = 0; k < days.length; k++) {
      const m = ymOf(days[k].time), cur = M[M.length - 1];
      if (!cur || cur.ym !== m) M.push({ ym: m, sum: days[k].close, cnt: 1, lastDay: k,
        whole: M.length > 0 || startsMonth(days[k].time) });
      else { cur.sum += days[k].close; cur.cnt++; cur.lastDay = k; }
    }
    const A = [], at = [], lab = [];                // the months that have ENDED: average, last day, label
    for (let j = 0; j < M.length - 1; j++) if (M[j].whole) { A.push(M[j].sum / M[j].cnt); at.push(M[j].lastDay); lab.push(M[j].ym); }
    const read = (AA, m) => {
      let path = 0; for (let k = m - N + 1; k <= m; k++) path += Math.abs(AA[k] - AA[k - 1]);
      const net = AA[m] - AA[m - N];
      return { net, chg: net / AA[m - N], er: path > 0 ? Math.abs(net) / path : 0 };
    };
    const out = []; let pos = null;
    for (let m = N; m < A.length; m++) {
      const r = read(A, m), k = at[m], px = days[k].close;
      if (pos) {
        if (r.net < 0 || r.er < E / 2) { out.push(Object.assign(pos, { exitK: k, exitPx: px, why: r.net < 0 ? 'TREND' : 'CHOP' })); pos = null; }
      } else if (r.net > 0 && r.er >= E) pos = { k0: k, entry: px, stop: A[m + 1 - N] };
    }
    const rec = (t, open) => {
      const exitIdx = open ? n - 1 : days[t.exitK].last, exit = open ? c[n - 1].close : t.exitPx;
      const risk0 = t.entry - t.stop, rMult = risk0 > 0 ? (exit - t.entry) / risk0 : exit / t.entry - 1;
      return { dir: 'long', poiIdx: days[t.k0].last, fvgIdx: -1, zoneLow: t.stop, zoneTop: t.entry, sweepIdx: -1,
        targetPool: open ? 'OPEN' : t.why, entry: t.entry, stop: t.stop, target: exit, exitPrice: exit, tp: null,
        entryIdx: days[t.k0].last, exitIdx, outcome: open ? 'open' : (rMult >= 0 ? 'win' : 'loss'), frac: 1,
        rr: +rMult.toFixed(2), rMult: +rMult.toFixed(4), scale: null, exitRest: exit, ...(open ? { remain: 1 } : {}) };
    };
    const trades = out.map((t) => rec(t, false));
    if (pos) trades.push(rec(pos, true));
    // the monthly average on the chart's own bars (the running month shows its average so far)
    const lines = { avg: new Array(n).fill(NaN) };
    for (let j = 0; j < M.length; j++) {
      if (!M[j].whole) continue;
      const v = M[j].sum / M[j].cnt, d0 = j ? M[j - 1].lastDay + 1 : 0;
      for (let i = days[d0].first; i <= days[M[j].lastDay].last; i++) lines.avg[i] = v;
    }
    // the advisor: the last month that decided, and the running month read as if it ended now
    const run = M[M.length - 1], m = A.length - 1, r = m >= N ? read(A, m) : null;
    let live = null;
    if (run && run.whole && A.length >= N) {
      const AA = A.concat([run.sum / run.cnt]), mm = AA.length - 1, lr = read(AA, mm);
      live = { avg: AA[mm], days: run.cnt, chg: lr.chg, er: lr.er, line: AA[mm - N],
        would: pos ? (lr.net < 0 || lr.er < E / 2 ? 'sell' : 'hold') : (lr.net > 0 && lr.er >= E ? 'buy' : 'wait') };
    }
    const mon = (x) => `${Math.floor(x / 12)}-${String(x % 12 + 1).padStart(2, '0')}`;
    const adv = { months: N, er: E, have: A.length, need: N + 1, inPos: !!pos,
      read: r ? { month: mon(lab[m]), avg: A[m], chg: r.chg, er: r.er } : null, live,
      running: run ? mon(run.ym) : null,
      decideAt: run ? Date.UTC(Math.floor((run.ym + 1) / 12), (run.ym + 1) % 12, 1) / 1000 : null,
      signals: [
        { name: `${N}-month change of the monthly average is up${r ? ` (${r.chg >= 0 ? '+' : ''}${(r.chg * 100).toFixed(1)}%)` : ''}`, ok: !!(r && r.net > 0) },
        { name: `Clean move: efficiency ${r ? r.er.toFixed(2) : '—'} (buy ≥ ${E}, stay in ≥ ${+(E / 2).toFixed(2)})`, ok: !!(r && r.er >= (pos ? E / 2 : E)) },
      ] };
    return { trades, lines, adv };
  }

  // ---- quant investment strategies (no SMC structure involved) --------------
  // The three systems the big systematic firms actually run, long-only spot, daily bars:
  //  tsmom   — time-series momentum / CTA trend (AQR, Man AHL): long while close > SMA(200)
  //            AND the 90d return is positive; flat the moment either fails.
  //  meanrev — short-term mean reversion (Connors-style stat-arb): in an uptrend, buy panic
  //            (z-score of close vs SMA20 < −1.5), sell the bounce back to the mean.
  //  donch   — Donchian channel breakout, the original Turtle/managed-futures system:
  //            buy a close above the 55d high, trail out on a close below the 20d low.
  // Every trade carries rMult (realized R vs the initial stop) so the risk-model equity and
  // the all-in compounding both work from the same records.
  //  composite — the pro build: an ENSEMBLE of the three trend signals (200d MA, 90d momentum,
  //            55d channel mid) with VOLATILITY TARGETING (exposure = volTarget/realizedVol) and
  //            a hard stop. Signal blending + vol targeting are the two techniques that define
  //            institutional CTA books. Each hold carries `frac` = the vol-sized exposure.
  // Optional liquidity gate (`liqTargets`): only enter when the estimated liquidation fuel
  // resting ABOVE price (within ±25%) outweighs the fuel below — the Coinglass-style magnet map.
  function runQuant(c, p, a, pools) {
    const n = c.length, trades = [];
    // TIMEFRAME SCALING: every lookback param is denominated in DAYS and converted to bars,
    // so "SMA200" is 200 days on any TF (1200 bars on 4h, ~29 bars on 1w) — the same economic
    // signal everywhere. Stop multiples scale by √(bars/day) so stop DISTANCES stay constant
    // in daily-vol terms (per-bar ATR shrinks ~√bpd on lower TFs).
    const dt = barDt(c);
    const bpd = 86400 / dt;
    const S = (days) => Math.max(2, Math.round(days * bpd));
    const sf = Math.max(0.8, Math.sqrt(bpd));   // floor: above-daily TFs keep a workable stop distance
    const maLen = S(p.tsmomMa), lookLen = S(p.tsmomLook), inLen = S(p.donchIn), outLen = S(p.donchOut),
      w20 = S(20), volWin = S(30);
    // liqbrk's 149 MA is counted in BARS of the chart being traded, not days — deliberately not
    // passed through S(). 0 (or anything < 2) disables the filter. See ALGORITHM.md.
    const lbMaBars = Math.max(0, Math.round(p.lbMaBars || 0));
    // Warm-up is PER STRATEGY. maLen is the 200-day MA — on 15m that is 19,200 bars, so guarding
    // every strategy with it silently returned zero trades for the intraday systems on any window
    // shorter than 200 days (liqbrk needs 5 days, not 200).
    const warm = p.strategy === 'liqbrk'
      ? Math.max(S(p.lbTrend), S(p.lbBreak), S(1), lbMaBars) + 2                 // lbMaBars is bar-native: no S()
      : maLen;
    if (n < warm + 2) return { trades, advice: null };
    const closes = c.map((x) => x.close);
    const sma = (len) => {
      const out = new Array(n).fill(NaN);
      let s = 0;
      for (let i = 0; i < n; i++) { s += closes[i]; if (i >= len) s -= closes[i - len]; if (i >= len - 1) out[i] = s / len; }
      return out;
    };
    const maL = sma(maLen), ma20 = sma(w20);
    const std20 = new Array(n).fill(NaN);
    for (let i = w20 - 1; i < n; i++) {
      let s = 0;
      for (let j = i - w20 + 1; j <= i; j++) { const d = closes[j] - ma20[i]; s += d * d; }
      std20[i] = Math.sqrt(s / w20);
    }
    const hiN = new Array(n).fill(Infinity), loN = new Array(n).fill(-Infinity), loIn = new Array(n).fill(Infinity);
    for (let i = 1; i < n; i++) {                                  // prior n-day extremes (exclusive of today)
      let h = -Infinity, l = Infinity, li = Infinity;
      for (let j = Math.max(0, i - inLen); j < i; j++) { if (c[j].high > h) h = c[j].high; if (c[j].low < li) li = c[j].low; }
      for (let j = Math.max(0, i - outLen); j < i; j++) if (c[j].low < l) l = c[j].low;
      hiN[i] = h; loN[i] = l; loIn[i] = li;
    }
    // realized 30d volatility, annualized — the denominator of vol targeting
    const volA = new Array(n).fill(0);
    {
      const lr = new Array(n).fill(0);
      const ann = Math.sqrt(365 * bpd);
      for (let i = 1; i < n; i++) lr[i] = Math.log(closes[i] / closes[i - 1]);
      for (let i = volWin + 1; i < n; i++) {
        let m = 0;
        for (let j = i - volWin + 1; j <= i; j++) m += lr[j];
        m /= volWin;
        let s = 0;
        for (let j = i - volWin + 1; j <= i; j++) { const d = lr[j] - m; s += d * d; }
        volA[i] = Math.sqrt(s / (volWin - 1)) * ann;
      }
    }
    const volFrac = (i) => Math.min(1, Math.max(0.15, p.volTarget / (volA[i] || 1)));
    // liquidation-magnet balance around price (context gate; pools may be empty)
    const liqBal = (i, px) => {
      let up = 0, dn = 0, nearUp = null, nearDn = null;
      for (const q of (pools || [])) {
        if (!q.liq || q.i >= i || !(q.sweptIdx === -1 || q.sweptIdx > i)) continue;
        if (q.price > px && q.price < px * 1.25) { up += q.weight; if (nearUp == null || q.price < nearUp) nearUp = q.price; }
        else if (q.price < px && q.price > px * 0.75) { dn += q.weight; if (nearDn == null || q.price > nearDn) nearDn = q.price; }
      }
      return { up, dn, nearUp, nearDn };
    };
    const magnetOK = (i, px) => !p.liqTargets || !(pools && pools.length) || (() => { const b = liqBal(i, px); return b.up >= b.dn; })();
    const compScore = (i, px) => (px > maL[i] ? 1 : 0) + (i >= lookLen && px > closes[i - lookLen] ? 1 : 0) + (px > (hiN[i] + loIn[i]) / 2 ? 1 : 0);

    // LIQBRK precompute — a breakout IS a liquidity event: the stops of shorts plus resting
    // breakout orders sit above the prior n-day high, and taking them is what fuels continuation.
    // Benched on ZEC 15m (69k bars): the forward-return scan showed top-of-range / above-VWAP /
    // high-RSI states return 2–3× baseline MONOTONICALLY, while "discount" states returned LESS
    // than random. So we join the raid instead of fading it. See ALGORITHM.md.
    let lb = null;
    if (p.strategy === 'liqbrk') {
      const bL = S(p.lbBreak), eL = S(p.lbExit), vL = Math.max(2, S(1));
      const hiB = new Array(n).fill(Infinity), loE = new Array(n).fill(-Infinity), rv = new Array(n).fill(1);
      for (let i = 1; i < n; i++) {
        let h = -Infinity, l = Infinity;
        for (let j = Math.max(0, i - bL); j < i; j++) if (c[j].high > h) h = c[j].high;
        for (let j = Math.max(0, i - eL); j < i; j++) if (c[j].low < l) l = c[j].low;
        hiB[i] = h; loE[i] = l;
      }
      let vs = 0;
      for (let i = 0; i < n; i++) {
        const v = c[i].volume || 0;
        vs += v; if (i >= vL) vs -= (c[i - vL].volume || 0);
        const avg = vs / Math.min(i + 1, vL);
        rv[i] = avg > 0 ? v / avg : 1;
      }
      // MARKET GATE: BTC above its n-day MA, read from the last BTC candle CLOSED by this candle's
      // close (two-pointer on close times, so any BTC timeframe works and nothing leaks forward),
      // OR, only when lbLeadPump > 0 (off by default since Nov 2026), this coin up ≥ lbLeadPump over
      // 30 days. Gate arrays stay all-true when it is off.
      const btcOk = new Array(n).fill(true), leadOk = new Array(n).fill(false);
      let btcMissing = false, btcRef = null;
      if (p.lbBtcMaDays > 0) {
        const B = p.btc;
        if (B && B.length > 1) {
          const dB = barDt(B), L = Math.max(2, Math.round(p.lbBtcMaDays * 86400 / dB));
          const up = new Array(B.length).fill(false), maB = new Array(B.length).fill(NaN);
          let s = 0;
          for (let j = 0; j < B.length; j++) { s += B[j].close; if (j >= L) s -= B[j - L].close; if (j >= L - 1) { maB[j] = s / L; up[j] = B[j].close > maB[j]; } }
          for (let i = 0, j = -1; i < n; i++) {
            while (j + 1 < B.length && barEnd(B[j + 1].time, dB) <= barEnd(c[i].time, dt)) j++;
            btcOk[i] = j >= 0 && up[j];
            if (i === n - 1 && j >= 0 && isFinite(maB[j])) btcRef = { ma: maB[j], px: B[j].close };   // where BTC stands now
          }
        } else btcMissing = true;
        if (p.lbLeadPump > 0) { const L30 = S(30); for (let i = L30; i < n; i++) leadOk[i] = closes[i] >= (1 + p.lbLeadPump) * closes[i - L30]; }
      }
      lb = { hiB, loE, rv, maT: sma(S(p.lbTrend)),
             // bar-native 149 MA of THIS chart's timeframe; null when the filter is off
             maBars: lbMaBars >= 2 ? sma(lbMaBars) : null,
             btcOk, leadOk, btcMissing, btcRef, gate: (i) => btcMissing || btcOk[i] || leadOk[i],
             // the initial stop's distance as a fraction of an entry at `px`, and the entry gate on it (lbMaxStop)
             stopDist: (i, px) => (px > 0 ? p.lbStop * a[i] / px : Infinity),
             stopOk: (i, px) => !(p.lbMaxStop > 0) || p.lbStop * a[i] <= p.lbMaxStop * px };
    }

    let pos = null, sigRun = 0;
    const close = (i, exit, why) => {
      const exitRest = exit;
      if (pos.scale) exit = pos.scale.w * pos.scale.px + (1 - pos.scale.w) * exit;   // weighted: both halves
      const risk0 = pos.entry - pos.stop;
      const rMult = (isFinite(risk0) && risk0 > 0) ? (exit - pos.entry) / risk0 : (exit / pos.entry - 1);
      trades.push({ dir: 'long', poiIdx: pos.entryIdx, fvgIdx: -1, zoneLow: pos.stop, zoneTop: pos.entry,
        sweepIdx: -1, targetPool: why, entry: pos.entry, stop: pos.stop, target: exit, exitPrice: exit,
        tp: pos.tp || null, entryIdx: pos.entryIdx, exitIdx: i, outcome: rMult >= 0 ? 'win' : 'loss', frac: pos.frac || 1,
        rr: +rMult.toFixed(2), rMult: +rMult.toFixed(4), scale: pos.scale || null, exitRest });
      pos = null;
    };
    // CYCLE runs on its own daily machine (runCycle above) — its trades join the list as-is
    const cy = p.strategy === 'cycle' ? runCycle(c, p) : null;
    if (cy) for (const t of cy.trades) trades.push(t);
    // GOLD runs on its own monthly machine (runGold above), the same way
    const gd = p.strategy === 'gold' ? runGold(c, p) : null;
    if (gd) for (const t of gd.trades) trades.push(t);

    const persistN = Math.max(1, S(p.persist));                   // persistence is day-denominated too
    for (let i = cy || gd ? n : warm; i < n; i++) {
      const px = closes[i];
      if (p.strategy === 'tsmom') {
        const on = px > maL[i] && i >= lookLen && px > closes[i - lookLen];
        sigRun = on ? sigRun + 1 : 0;
        if (!pos && sigRun >= persistN && magnetOK(i, px)) pos = { entry: px, stop: px - p.qStop * sf * a[i], entryIdx: i };
        else if (pos && !on) close(i, px, 'TREND');
      } else if (p.strategy === 'liqbrk') {
        if (pos) {
          if (c[i].low <= pos.stop) close(i, pos.stop, 'STOP');
          else {
            // scale-out: half goes at entry + lbScaleR·R the first time a high touches it
            if (pos.tp && !pos.scale && c[i].high >= pos.tp) pos.scale = { idx: i, px: pos.tp, w: 0.5 };
            if (px < lb.loE[i]) close(i, px, 'TRAIL');
          }
        } else if (px > lb.hiB[i] && closes[i - 1] <= lb.hiB[i - 1]   // FIRST close through the pool
                   && px > lb.maT[i] && lb.rv[i] >= p.lbRelVol
                   && (!lb.maBars || px > lb.maBars[i])            // entry price above the 149-bar MA
                   && (!(p.lbBrkExt > 0) || (px - lb.hiB[i]) >= p.lbBrkExt * a[i])  // decisive break
                   && lb.gate(i)                                   // BTC > its 50d MA (or a leader, if lbLeadPump > 0)
                   && lb.stopOk(i, px)                             // the stop would sit ≤ lbMaxStop under the entry
                   && magnetOK(i, px)) {
          const stop = px - p.lbStop * a[i];
          pos = { entry: px, stop, entryIdx: i, tp: p.lbScaleR > 0 ? px + p.lbScaleR * (px - stop) : null };
        }
      } else {                                                     // donch
        if (pos) {
          if (c[i].low <= pos.stop) close(i, pos.stop, 'STOP');
          else if (px < loN[i]) close(i, px, 'TRAIL');
        } else if (px > hiN[i] && magnetOK(i, px)) {
          pos = { entry: px, stop: px - p.qStop * sf * a[i], entryIdx: i };
        }
      }
    }
    if (pos) {
      const lastPx = closes[n - 1], risk0 = pos.entry - pos.stop;
      const last = pos.scale ? pos.scale.w * pos.scale.px + (1 - pos.scale.w) * lastPx : lastPx;
      trades.push({ dir: 'long', poiIdx: pos.entryIdx, fvgIdx: -1, zoneLow: pos.stop, zoneTop: pos.entry,
        sweepIdx: -1, targetPool: 'OPEN', entry: pos.entry, stop: pos.stop, target: last, exitPrice: last,
        // a scaled position has banked its target: tp then means nothing left to take
        tp: pos.scale ? null : (pos.tp || null), entryIdx: pos.entryIdx, exitIdx: n - 1, outcome: 'open', frac: pos.frac || 1,
        rr: +(risk0 > 0 ? (last - pos.entry) / risk0 : 0).toFixed(2), scale: pos.scale || null, exitRest: lastPx,
        remain: pos.scale ? 1 - pos.scale.w : 1, scaleTarget: pos.tp || null });
    }
    // the ADVISOR read: what the context says right now, at the last closed candle
    const i = n - 1, px = closes[i];
    const b = liqBal(i, px);
    // MARKET REGIME — DISPLAY ONLY. This classifies the backdrop for the portfolio screen;
    // it does NOT gate entries (no rule in ALGORITHM.md depends on it). A regime read needs
    // the MA's own SLOPE, not just price-vs-MA: a price/MA crossing test oscillates in a
    // grinding bear, which is exactly why sweeping lbTrend 5→200 days never fixed fold B.
    const regime = (() => {
      const lookback = S(30);
      if (!isFinite(maL[i]) || i - lookback < 0 || !isFinite(maL[i - lookback])) return { state: 'UNKNOWN' };
      const slope = maL[i] / maL[i - lookback] - 1;        // 200d MA change over the last 30 days
      const vsMa = px / maL[i] - 1;
      const up = slope > 0.01, down = slope < -0.01;
      const state = (up && vsMa > 0) ? 'BULL' : (down && vsMa < 0) ? 'BEAR' : 'NEUTRAL';
      // how long this state has held, so a fresh flip reads differently from a settled trend
      let held = 0;
      for (let j = i; j > Math.max(0, i - S(400)); j--) {
        if (!isFinite(maL[j]) || j - lookback < 0 || !isFinite(maL[j - lookback])) break;
        const sl = maL[j] / maL[j - lookback] - 1, vm = closes[j] / maL[j] - 1;
        const st = (sl > 0.01 && vm > 0) ? 'BULL' : (sl < -0.01 && vm < 0) ? 'BEAR' : 'NEUTRAL';
        if (st !== state) break;
        held++;
      }
      return { state, slope: +(slope * 100).toFixed(1), vsMa: +(vsMa * 100).toFixed(1),
        heldDays: +(held / bpd).toFixed(0), ma200: maL[i] };
    })();
    const advice = {
      px, stance: (trades.length && trades[trades.length - 1].outcome === 'open') ? 'IN' : 'CASH',
      signals: lb ? [
        { name: `Above the ${p.lbTrend}-day trend average`, ok: px > lb.maT[i] },
      ].concat(lb.maBars ? [
        { name: `Above the ${lbMaBars} MA of this chart's timeframe`, ok: px > lb.maBars[i] },
      ] : []).concat([
        { name: `Broke the ${p.lbBreak}-day high (liquidity taken)`, ok: px > lb.hiB[i] },
        { name: `Volume ≥ ${p.lbRelVol}× its daily average`, ok: lb.rv[i] >= p.lbRelVol },
        ...(p.lbBrkExt > 0 ? [{ name: `Broke it by ≥ ${p.lbBrkExt}× ATR (decisive)`,
                                ok: (px - lb.hiB[i]) >= p.lbBrkExt * a[i] }] : []),
        ...(p.lbBtcMaDays > 0 ? [{ name: lb.btcMissing ? `BTC ${p.lbBtcMaDays}-day MA — BTC data missing, gate skipped`
            : `BTC above its ${p.lbBtcMaDays}-day MA${p.lbLeadPump > 0 ? ` (or coin +${Math.round(p.lbLeadPump * 100)}% in 30 days)` : ''}`,
                                ok: lb.gate(i) }] : []),
        ...(p.lbMaxStop > 0 ? [{ name: `Stop within ${+(p.lbMaxStop * 100).toFixed(1)}% of the entry (now ${lb.stopDist(i, px) >= 1 ? 'over 100' : (lb.stopDist(i, px) * 100).toFixed(1)}%)`,
                                 ok: lb.stopOk(i, px) }] : []),
      ]) : [
        { name: 'Above 200-day average', ok: px > maL[i] },
        { name: '90-day momentum positive', ok: px > closes[i - lookLen] },
        { name: 'Above 55-day channel mid', ok: px > (hiN[i] + loIn[i]) / 2 },
      ],
      regime,
      // live liqbrk trigger levels — what price/volume still has to do for an entry to fire
      lb: lb ? {
        breakHigh: lb.hiB[i], trendMa: lb.maT[i], maBars: lb.maBars ? lb.maBars[i] : null,
        maBarsLen: lbMaBars, relVol: +lb.rv[i].toFixed(2), needVol: p.lbRelVol,
        trailLow: lb.loE[i], atr: a[i], stopIfEntered: px - p.lbStop * a[i],
        stopDist: +lb.stopDist(i, px).toFixed(4), maxStop: p.lbMaxStop,   // the stop's distance if bought at this price, and the limit (0 = none)
        btcGate: p.lbBtcMaDays > 0 ? { missing: lb.btcMissing, btcOk: !lb.btcMissing && lb.btcOk[i], leadOk: lb.leadOk[i],
          open: lb.gate(i), maDays: p.lbBtcMaDays, leadPump: p.lbLeadPump } : null,
        scaleR: p.lbScaleR,
        toBreak: +((lb.hiB[i] / px - 1) * 100).toFixed(2),   // % price must still rise (<0 = already above)
      } : null,
      // live exit levels for Trend Follow / Turtle, as the NEXT close will be judged (alerts and the Advisor say them):
      // tsmom sells on a close under the 200-day MA or under the close lookLen bars back; donch on a close under the
      // lowest low of the last outLen bars (this bar included) or at its stop
      q: (p.strategy === 'tsmom' || p.strategy === 'donch') ? (() => {
        let lo = Infinity; for (let j = Math.max(0, i + 1 - outLen); j <= i; j++) if (c[j].low < lo) lo = c[j].low;
        return { ma: maL[i], maDays: p.tsmomMa, ref: i + 1 - lookLen >= 0 ? closes[i + 1 - lookLen] : null, refDays: p.tsmomLook,
          chanLow: lo, outDays: p.donchOut, chanHigh: Math.max(hiN[i], c[i].high), inDays: p.donchIn };
      })() : null,
      z: std20[i] > 0 ? +((px - ma20[i]) / std20[i]).toFixed(2) : 0,
      volAnn: +volA[i].toFixed(2), alloc: +volFrac(i).toFixed(2),
      liqUp: b.up, liqDn: b.dn, nearUp: b.nearUp, nearDn: b.nearDn,
    };
    // NEXT ENTRY (Nov 2026; the Portfolio's radar ranks every strategy by it): what THIS candle's close needs for a buy,
    // read off the same rules as the loop above. null while a position opened on an earlier candle is held; a position
    // that opened on this very candle still gets its read, flagged `entered` (on a still-forming candle the app calls
    // that a buy signal forming). trig = the level the close must clear; gap = % from the last price to it (≤ 0:
    // already above); run / need = closes in a row so far / needed; blocked = rules that price alone cannot meet on
    // this close; conds = the strategy's own entry rules as of now.
    const pct = (t) => (isFinite(t) && px > 0) ? +((t / px - 1) * 100).toFixed(2) : null;
    advice.next = null;
    if (!cy && !gd && (!pos || pos.entryIdx === i)) {
      const entered = !!pos;
      if (p.strategy === 'tsmom') {
        const ref = i >= lookLen ? closes[i - lookLen] : NaN, trig = Math.max(maL[i], ref);
        advice.next = { path: 'trend', trig, gap: pct(trig), run: sigRun, need: persistN, unit: 'bar', blocked: [], entered,
          levels: { ma: maL[i], ref },
          conds: [{ name: `Close above the ${p.tsmomMa}-day MA`, ok: px > maL[i] },
                  { name: `Close above the close ${p.tsmomLook} days back`, ok: px > ref },
                  { name: dt >= 6 * 86400 ? `Both, ${persistN} ${dt >= 27 * 86400 ? 'monthly' : 'weekly'} closes in a row` : `Both, ${p.persist} days in a row`, ok: sigRun >= persistN }] };
      } else if (p.strategy === 'donch') {
        advice.next = { path: 'break', trig: hiN[i], gap: pct(hiN[i]), run: 0, need: 1, unit: 'bar', blocked: [], entered,
          levels: { high: hiN[i] }, conds: [{ name: dt >= 27 * 86400 ? `Close above the ${inLen}-month high` : `Close above the ${p.donchIn}-day high`, ok: px > hiN[i] }] };
      } else if (lb) {
        // the close must clear every price rule at once: the 2-day high by lbBrkExt × ATR, the trend average, the 149 MA
        const brk = lb.hiB[i] + (p.lbBrkExt > 0 ? p.lbBrkExt * a[i] : 0);
        const base = Math.max(brk, lb.maT[i], lb.maBars ? lb.maBars[i] : -Infinity);
        let trig = base;
        const blocked = [], L30 = S(30);
        // BTC under its MA: no buy (the default), or with lbLeadPump > 0 only a 30-day leader may buy, so the close must
        // ALSO reach +lbLeadPump over 30 days (`lead`; null without the rescue). `base` keeps the level that applies once
        // BTC is back above its MA.
        const btcUnder = p.lbBtcMaDays > 0 && !lb.btcMissing && !lb.btcOk[i];
        const lead = btcUnder && p.lbLeadPump > 0 && i >= L30 ? (1 + p.lbLeadPump) * closes[i - L30] : null;
        if (btcUnder) {
          if (lead != null) trig = Math.max(base, lead);
          // a coin leading right now may still buy; btcGap = how far BTC must rise to clear its MA again
          if (!lb.leadOk[i]) blocked.push({ why: 'btc', maDays: p.lbBtcMaDays, lead,
            btcGap: lb.btcRef ? +((lb.btcRef.ma / lb.btcRef.px - 1) * 100).toFixed(2) : null });
        }
        // FIRST close through: the last candle already closed above its own 2-day high, so this one cannot buy
        if (!(i > 0 && closes[i - 1] <= lb.hiB[i - 1])) blocked.push({ why: 'fresh' });
        // the stop's distance at the price a buy would happen (this close if it is already through, else the trigger),
        // read with this candle's ATR as it stands, like `trig` itself. Over lbMaxStop there is no buy. A candle that
        // runs far to reach its trigger widens its own ATR, so a level many % away can still end blocked on the day
        const buyPx = Math.max(px, trig);
        if (!lb.stopOk(i, buyPx)) blocked.push({ why: 'stop', dist: +lb.stopDist(i, buyPx).toFixed(4), max: p.lbMaxStop });
        advice.next = { path: 'break', trig, gap: pct(trig), base, baseGap: pct(base), run: 0, need: 1, unit: 'bar', blocked, entered,
          levels: { high: lb.hiB[i], brk, trend: lb.maT[i], maBars: lb.maBars ? lb.maBars[i] : null },
          vol: { now: +lb.rv[i].toFixed(2), need: p.lbRelVol }, conds: advice.signals };
      }
    }
    let cycleLines = null, goldLines = null;
    if (cy) { advice.cycle = cy.adv; advice.next = cy.adv.next || null; cycleLines = cy.lines; }   // UI projects buy band (200w→×1.1) and sell band (1.85–2.4×200d)
    if (gd) { advice.gold = gd.adv; advice.signals = gd.adv.signals; goldLines = gd.lines; }
    return { trades, advice, cycleLines, goldLines };
  }

  // ---- arm a resting order after a confirmed break --------------------------
  // Called at the confirmation candle (BOS or CHoCH). strong = the sweep extreme the displacement
  // left from; extreme = the current SS price (for the FVG-target fallback). Returns the pending
  // order (limit inside the manipulation FVG) or null when the playbook conditions aren't met.
  function armOrder(c, dir, bosIdx, strongPrice, strongIdx, extreme, pools, fvgs, p, a) {
    const long = dir === 'long';
    // 1) MANIPULATION — the sweep extreme must have run a resting pool (took stops, then reversed)
    let sweepPool = null;
    const from = Math.max(0, strongIdx - p.poiHorizon);
    for (const q of pools) {
      if (q.liq && !p.liqSweep) continue;                       // liq bands as targets only
      if (q.side !== (long ? 'SSL' : 'BSL') || q.sweptIdx < from || q.sweptIdx > bosIdx) continue;
      if (long ? strongPrice <= q.price : strongPrice >= q.price) { sweepPool = q; break; }
    }
    if (p.reqSweep && !sweepPool) return null;
    // stop hides beyond the sweep wick, shared by every candidate zone of this leg
    const stop = long
      ? (sweepPool ? Math.min(strongPrice, sweepPool.price) : strongPrice) - 0.1 * a[strongIdx]
      : (sweepPool ? Math.max(strongPrice, sweepPool.price) : strongPrice) + 0.1 * a[strongIdx];
    const range = long ? c[bosIdx].close - strongPrice : strongPrice - c[bosIdx].close;
    if (range <= 0) return null;

    // grade one candidate zone: entry fibLevel deep, target = nearest unswept opposite pool
    // paying ≥ minRR (closest magnet = highest hit-rate); FVG fallback; under minRR ⇒ reject
    const grade = (zLow, zTop, zIdx) => {
      const entry = long ? zTop - p.fibLevel * (zTop - zLow) : zLow + p.fibLevel * (zTop - zLow);
      if (long ? entry > strongPrice + p.discount * range : entry < strongPrice - p.discount * range) return null;
      const risk = long ? entry - stop : stop - entry;
      if (risk <= 0) return null;
      let target = null, targetPool = long ? 'BSL' : 'SSL';
      const cands = pools
        .filter((q) => (!q.liq || p.liqTargets) && q.side === targetPool && (q.sweptIdx === -1 || q.sweptIdx > bosIdx) && (long ? q.price > entry : q.price < entry))
        .sort((u, v) => (long ? u.price - v.price : v.price - u.price));
      for (const q of cands) {
        const rr = (long ? q.price - entry : entry - q.price) / risk;
        if (rr >= p.minRR) { target = q.price; break; }
      }
      if (target == null) {
        const t2 = pickTarget(c, fvgs, p, a, dir, entry, bosIdx, extreme, stop);
        if ((long ? t2 - entry : entry - t2) / risk >= p.minRR) { target = t2; targetPool = 'FVG'; }
      }
      if (target == null) return null;
      return { dir, fvgIdx: zIdx, zoneLow: zLow, zoneTop: zTop, entry, stop, target, targetPool,
        sweepIdx: sweepPool ? sweepPool.sweptIdx : -1, bosIdx, expiry: bosIdx + p.poiHorizon };
    };

    // FVG mode — every fresh major FVG of the displacement leg is a valid footprint. Grade
    // each and keep the SHALLOWEST survivor: the zone price retraces into most often, so the
    // highest fill-rate that still clears the quality bar.
    let best = null;
    for (const x of fvgs) {
      if (x.type !== (long ? 'bull' : 'bear') || x.i <= strongIdx || x.i > bosIdx) continue;
      if ((x.top - x.bottom) < p.fvgMult * a[x.i]) continue;
      let fresh = true;
      for (let j = x.i + 2; j <= bosIdx; j++) if (c[j].low <= x.top && c[j].high >= x.bottom) { fresh = false; break; }
      if (!fresh) continue;
      const g = grade(x.bottom, x.top, x.i);
      if (g && (!best || (long ? g.entry > best.entry : g.entry < best.entry))) best = g;
    }
    return best;
  }

  // ---- the state machine ---------------------------------------------------
  // htfBias: optional per-candle 'bull'/'bear' array — only take with-bias trades.
  // biasOnly: skip liquidity/trade work (used when we just need this timeframe's trend series).
  function walkStructure(c, extPiv, fvgs, p, a, htfBias, biasOnly, poolsIn) {
    const n = c.length;
    const highs = extPiv.filter((x) => x.kind === 'H');
    const lows = extPiv.filter((x) => x.kind === 'L');
    const legs = [], events = [], trades = [], trendAt = new Array(n).fill('bull');
    if (lows.length < 1 || highs.length < 1) return { legs, events, trades, trendAt, trend: null };

    const pools = poolsIn || (biasOnly ? [] : detectLiquidity(c, extPiv, a, p.eqTol));

    // last confirmed swing high/low strictly before candle i (pointer walk)
    let hp = 0, lp = 0;
    const lastHigh = (i) => { while (hp < highs.length && highs[hp].i < i) hp++; return hp > 0 ? highs[hp - 1] : null; };
    const lastLow = (i) => { while (lp < lows.length && lows[lp].i < i) lp++; return lp > 0 ? lows[lp - 1] : null; };

    // init: bull from the first major low ("start marking from that major low")
    let trend = 'bull';
    let strong = { i: lows[0].i, price: lows[0].price };          // Strong Low (bull) / Strong High (bear)
    let refHigh = highs.find((h) => h.i > strong.i) || null;      // high to close above for BOS↑
    let refLow = null;                                            // low to close below for BOS↓
    let ssIdx = refHigh ? refHigh.i : strong.i;                   // SuperSaiyyan extreme index
    let ssPrice = refHigh ? refHigh.price : c[strong.i].high;     // SS high (bull) / SS low (bear)
    let segStart = strong.i, busyUntil = -1;                       // one position at a time
    let pending = null;                                            // the resting limit order (see armOrder)
    const majorLowIdx = strong.i;

    const fill = (t, i) => {
      const sim = simTrade(c, i, t.dir, t.stop, t.target);
      trades.push({ dir: t.dir, poiIdx: t.fvgIdx, fvgIdx: t.fvgIdx, zoneLow: t.zoneLow, zoneTop: t.zoneTop,
        sweepIdx: t.sweepIdx, targetPool: t.targetPool, entry: t.entry, stop: t.stop, target: t.target,
        entryIdx: i, exitIdx: sim.exitIdx, outcome: sim.outcome,
        rr: +(Math.abs(t.target - t.entry) / Math.abs(t.entry - t.stop)).toFixed(2) });
      busyUntil = sim.exitIdx;
    };

    // nearest unswept opposite pool paying ≥ minRR (shared by soup & momo entries)
    const pickPoolTarget = (long, entry, risk, i) => {
      const cands = pools
        .filter((x) => (!x.liq || p.liqTargets) && x.side === (long ? 'BSL' : 'SSL') && (x.sweptIdx === -1 || x.sweptIdx > i) && (long ? x.price > entry : x.price < entry))
        .sort((u, v) => (long ? u.price - v.price : v.price - u.price));
      for (const x of cands) { const rr = (long ? x.price - entry : entry - x.price) / risk; if (rr >= p.minRR) return x.price; }
      return null;
    };
    // MOMO: market entry at the structure-breaking close, stop beyond the move's origin
    const momoEntry = (long, i, stopBase) => {
      if (i <= busyUntil) return;
      if (htfBias && htfBias[i] !== (long ? 'bull' : 'bear')) return;   // HTF context must agree
      const entry = c[i].close;
      const stop = long ? stopBase - 0.1 * a[i] : stopBase + 0.1 * a[i];
      const risk = long ? entry - stop : stop - entry;
      if (risk <= 0) return;
      const target = pickPoolTarget(long, entry, risk, i);
      if (target == null) return;
      const sim = simTrade(c, i + 1, long ? 'long' : 'short', stop, target);
      trades.push({ dir: long ? 'long' : 'short', poiIdx: i, fvgIdx: -1,
        zoneLow: long ? stopBase : entry, zoneTop: long ? entry : stopBase,
        sweepIdx: -1, targetPool: long ? 'BSL' : 'SSL', entry, stop, target,
        entryIdx: i, exitIdx: sim.exitIdx, outcome: sim.outcome,
        rr: +(Math.abs(target - entry) / risk).toFixed(2) });
      busyUntil = sim.exitIdx;
    };
    const zoneStrat = p.strategy === 'fvg' || p.strategy === 'scalp';  // retrace-zone strategies use pendings
    let pos = null;                                                    // regime strategy: the open position

    for (let i = strong.i + 1; i < n; i++) {
      const lh = lastHigh(i), ll = lastLow(i);

      // REGIME (trend hold): fully invested while structure AND the HTF context are bullish,
      // fully out otherwise. Entry/exit at the close of the candle that changes the answer.
      // (Uses the previous candle's trend state — no lookahead into this candle's flip.)
      if (p.strategy === 'regime' && !biasOnly) {
        const biasOK = !htfBias || htfBias[i] === 'bull';
        const exitNow = p.regimeExit === 'weekly' && htfBias ? !biasOK : (trend !== 'bull' || !biasOK);
        if (!pos && trend === 'bull' && biasOK) {
          pos = { entry: c[i].close, stop: strong.price - 0.1 * a[strong.i], entryIdx: i };
        } else if (pos && exitNow) {
          const exit = c[i].close, risk0 = pos.entry - pos.stop;
          const rMult = risk0 > 0 ? (exit - pos.entry) / risk0 : 0;
          trades.push({ dir: 'long', poiIdx: pos.entryIdx, fvgIdx: -1, zoneLow: pos.stop, zoneTop: pos.entry,
            sweepIdx: -1, targetPool: 'TRAIL', entry: pos.entry, stop: pos.stop, target: exit, exitPrice: exit,
            entryIdx: pos.entryIdx, exitIdx: i, outcome: rMult >= 0 ? 'win' : 'loss',
            rr: +rMult.toFixed(2), rMult: +rMult.toFixed(4) });
          pos = null;
        }
      }


      if (trend === 'bull') {
        if (c[i].high > ssPrice) { ssPrice = c[i].high; ssIdx = i; }
        if (lh && lh.i > strong.i && (!refHigh || lh.i > refHigh.i)) refHigh = lh;

        // resting long taps: FIRST touch fills (or burns the zone if we can't take it)
        if (pending && pending.dir === 'long') {
          if (c[i].low <= pending.entry) {
            const t = pending; pending = null;
            if (i > busyUntil) fill(t, i);
          } else if (i > pending.expiry) pending = null;           // stale — orders likely pulled
        }

        if (c[i].close < strong.price) {                         // CHoCH↓ → flip bearish
          legs.push({ trend: 'bull', startIdx: segStart, endIdx: i, strongIdx: strong.i, strongPrice: strong.price, ssIdx, ssPrice });
          events.push({ i, type: 'CHoCH↓', price: strong.price, note: 'close below Strong Low → BEARISH' });
          // the SS high was the manipulation (BSL sweep); this down-leg is the displacement.
          // Top-down: HTF must agree at setup time, else no order for this leg.
          pending = (!zoneStrat || biasOnly || p.longOnly || (htfBias && htfBias[i] !== 'bear')) ? null
            : armOrder(c, 'short', i, ssPrice, ssIdx, c[i].low, pools, fvgs, p, a);
          if (p.strategy === 'momo' && !biasOnly && !p.momoBosOnly && !p.longOnly) momoEntry(false, i, ssPrice);   // reversal momentum, stop above the SS high
          trend = 'bear'; strong = { i: ssIdx, price: ssPrice };  // SS high becomes the Strong High
          segStart = ssIdx; ssPrice = c[i].low; ssIdx = i; refLow = ll || null; refHigh = null;
          continue;
        }
        if (refHigh && c[i].close > refHigh.price) {             // BOS↑ → trail the Strong Low
          const newSL = (ll && ll.i > strong.i) ? { i: ll.i, price: ll.price } : strong;
          legs.push({ trend: 'bull', startIdx: segStart, endIdx: i, strongIdx: strong.i, strongPrice: strong.price, ssIdx, ssPrice });
          events.push({ i, type: 'BOS↑', price: refHigh.price, note: 'close above high → Strong Low shifts up' });
          if (zoneStrat && !biasOnly && (!htfBias || htfBias[i] === 'bull')) {
            const armed = armOrder(c, 'long', i, strong.price, strong.i, ssPrice, pools, fvgs, p, a);
            if (armed) pending = armed;                          // fresh setup replaces the old order
          }
          if (p.strategy === 'momo' && !biasOnly) momoEntry(true, i, newSL.price); // continuation, stop below the trailing low
          strong = newSL; segStart = i; ssPrice = c[i].high; ssIdx = i; refHigh = null;
        }
      } else {                                                    // ---- BEARISH (mirror) ----
        if (c[i].low < ssPrice) { ssPrice = c[i].low; ssIdx = i; }
        if (ll && ll.i > strong.i && (!refLow || ll.i > refLow.i)) refLow = ll;

        if (pending && pending.dir === 'short') {
          if (c[i].high >= pending.entry) {
            const t = pending; pending = null;
            if (i > busyUntil) fill(t, i);
          } else if (i > pending.expiry) pending = null;
        }

        if (c[i].close > strong.price) {                         // CHoCH↑ → flip bullish
          legs.push({ trend: 'bear', startIdx: segStart, endIdx: i, strongIdx: strong.i, strongPrice: strong.price, ssIdx, ssPrice });
          events.push({ i, type: 'CHoCH↑', price: strong.price, note: 'close above Strong High → BULLISH' });
          // the SS low was the manipulation (SSL sweep); this up-leg is the displacement
          pending = (!zoneStrat || biasOnly || (htfBias && htfBias[i] !== 'bull')) ? null
            : armOrder(c, 'long', i, ssPrice, ssIdx, c[i].high, pools, fvgs, p, a);
          if (p.strategy === 'momo' && !biasOnly && !p.momoBosOnly) momoEntry(true, i, ssPrice);   // reversal momentum, stop below the SS low
          trend = 'bull'; strong = { i: ssIdx, price: ssPrice };  // SS low becomes the new Strong Low
          segStart = ssIdx; ssPrice = c[i].high; ssIdx = i; refHigh = lh || null; refLow = null;
          continue;
        }
        if (refLow && c[i].close < refLow.price) {               // BOS↓ → trail the Strong High
          const newSH = (lh && lh.i > strong.i) ? { i: lh.i, price: lh.price } : strong;
          legs.push({ trend: 'bear', startIdx: segStart, endIdx: i, strongIdx: strong.i, strongPrice: strong.price, ssIdx, ssPrice });
          events.push({ i, type: 'BOS↓', price: refLow.price, note: 'close below low → Strong High shifts down' });
          if (zoneStrat && !biasOnly && !p.longOnly && (!htfBias || htfBias[i] === 'bear')) {
            const armed = armOrder(c, 'short', i, strong.price, strong.i, ssPrice, pools, fvgs, p, a);
            if (armed) pending = armed;
          }
          if (p.strategy === 'momo' && !biasOnly && !p.longOnly) momoEntry(false, i, newSH.price); // continuation, stop above the trailing high
          strong = newSH; segStart = i; ssPrice = c[i].low; ssIdx = i; refLow = null;
        }
      }
    }
    if (pos) {                                                       // regime position still on at end of data
      const last = c[n - 1].close, risk0 = pos.entry - pos.stop;
      trades.push({ dir: 'long', poiIdx: pos.entryIdx, fvgIdx: -1, zoneLow: pos.stop, zoneTop: pos.entry,
        sweepIdx: -1, targetPool: 'TRAIL', entry: pos.entry, stop: pos.stop, target: last, exitPrice: last,
        entryIdx: pos.entryIdx, exitIdx: n - 1, outcome: 'open',
        rr: +(risk0 > 0 ? (last - pos.entry) / risk0 : 0).toFixed(2) });
    }
    legs.push({ trend, startIdx: segStart, endIdx: n - 1, strongIdx: strong.i, strongPrice: strong.price, ssIdx, ssPrice });
    // per-candle trend series (as-of that candle's flip), for HTF confluence use
    const flipEv = events.filter((e) => e.type.indexOf('CHoCH') === 0);
    let cur = 'bull', ei = 0;
    for (let i = 0; i < n; i++) { while (ei < flipEv.length && flipEv[ei].i <= i) { cur = flipEv[ei].type === 'CHoCH↑' ? 'bull' : 'bear'; ei++; } trendAt[i] = cur; }
    return { legs, events, trades, trendAt, trend, strong, ssIdx, ssPrice, majorLowIdx };
  }

  // ---- higher-timeframe confluence -----------------------------------------
  // Aggregate the base candles into HTF candles (group every `mult`), run the same trend
  // machine on them, and expand the HTF trend back to a per-base-candle bias — using only
  // the LAST CLOSED HTF candle for each base candle (no lookahead).
  function aggregateHTF(c, mult) {
    const out = [];
    for (let i = 0; i < c.length; i += mult) {
      let hi = -Infinity, lo = Infinity;
      const end = Math.min(c.length, i + mult);
      for (let j = i; j < end; j++) { if (c[j].high > hi) hi = c[j].high; if (c[j].low < lo) lo = c[j].low; }
      out.push({ time: c[i].time, open: c[i].open, close: c[end - 1].close, high: hi, low: lo });
    }
    return out;
  }
  function computeHtfBias(c, p) {
    const mult = Math.max(1, Math.round(p.htfMult || 1));
    if (mult <= 1) return null;
    const hc = aggregateHTF(c, mult);
    if (hc.length < 6) return null;
    const ha = atr(hc, p.atrLen);
    const hExt = labelStructure(detectPivots(hc, p.htfExtMult > 0 ? p.htfExtMult : p.extMult, ha));
    const hw = walkStructure(hc, hExt, detectFVG(hc), p, ha, null, true);   // biasOnly
    if (!hw.trendAt) return null;
    const bias = new Array(c.length).fill(null);
    for (let i = 0; i < c.length; i++) {
      const k = Math.floor(i / mult) - 1;                                    // last CLOSED HTF bar
      bias[i] = (k >= 0 && k < hw.trendAt.length) ? hw.trendAt[k] : null;
    }
    return bias;
  }

  // ---- main -----------------------------------------------------------------
  function detectAll(candles, params) {
    const p = Object.assign({}, DEFAULTS, params || {});
    if (params && params.largeMult != null && params.intMult == null) p.intMult = params.largeMult;
    // SCALPER = the fvg playbook on finer structure: 3×ATR swings unless the user tuned ext
    if (p.strategy === 'scalp' && (!params || params.extMult == null || +params.extMult === DEFAULTS.extMult)) p.extMult = 3.0;
    // REGIME reads its HTF context at 2×ATR (faster flips) unless the user tuned it
    if (p.strategy === 'regime' && (!params || !params.htfExtMult)) p.htfExtMult = 2.0;
    if (p.extMult <= p.intMult) p.extMult = p.intMult * 2.5;
    const c = candles, a = atr(c, p.atrLen);

    const intPiv = detectPivots(c, p.intMult, a);
    const extPiv = labelStructure(detectPivots(c, p.extMult, a));
    const fvgs = detectFVG(c);
    const unmitigated = detectUnmitigated(c, p);
    const htfBias = computeHtfBias(c, p);
    const pools = detectLiquidity(c, extPiv, a, p.eqTol);
    if (p.useLiq) pools.push.apply(pools, detectLiqClusters(c, intPiv, a, p));
    const ws = walkStructure(c, extPiv, fvgs, p, a, htfBias, false, pools);

    // quant strategies replace the SMC trade stream; structure/pools remain as chart context
    const quant = ['cycle', 'tsmom', 'donch', 'liqbrk', 'gold'].indexOf(p.strategy) >= 0;
    const rq = quant ? runQuant(c, p, a, pools) : null;
    const trades = quant ? rq.trades : ws.trades;
    const longs = trades.filter((t) => t.dir === 'long'), shorts = trades.filter((t) => t.dir === 'short');
    const wins = trades.filter((t) => t.outcome === 'win').length;
    const losses = trades.filter((t) => t.outcome === 'loss').length;
    // quant stats over closed trades, in R units (win = +rr, loss = −1)
    const rs = trades.filter((t) => t.outcome !== 'open').sort((x, y) => x.entryIdx - y.entryIdx)
      .map((t) => (t.rMult != null ? t.rMult : (t.outcome === 'win' ? (t.rr || 0) : -1)));
    const expectancy = rs.length ? rs.reduce((s, x) => s + x, 0) / rs.length : 0;
    const stdR = rs.length > 1 ? Math.sqrt(rs.reduce((s, x) => s + (x - expectancy) * (x - expectancy), 0) / (rs.length - 1)) : 0;
    let streak = 0, maxLossStreak = 0;
    for (const x of rs) { streak = x < 0 ? streak + 1 : 0; if (streak > maxLossStreak) maxLossStreak = streak; }
    const summary = {
      trades: trades.length, longs: longs.length, shorts: shorts.length,
      wins, losses, open: trades.filter((t) => t.outcome === 'open').length,
      flips: ws.events.filter((e) => e.type.indexOf('CHoCH') === 0).length,
      winRate: (wins + losses) ? wins / (wins + losses) : 0,
      expectancy, stdR, sqn: stdR > 0 ? (expectancy / stdR) * Math.sqrt(rs.length) : 0, maxLossStreak,
    };

    return { params: p, atr: a, intPivots: intPiv, extPivots: extPiv, fvgs, unmitigated, htfBias, pools,
      legs: ws.legs, events: ws.events, trades, trend: ws.trend, strong: ws.strong,
      ssIdx: ws.ssIdx, ssPrice: ws.ssPrice, majorLowIdx: ws.majorLowIdx, summary,
      advice: quant ? rq.advice : null, cycleLines: quant ? rq.cycleLines : null, goldLines: quant ? rq.goldLines : null };
  }

  // Gross value multiple of a trade at bar j given that bar's close: after a scale-out the banked
  // half is fixed at its fill and only the remainder floats. Every equity path uses this.
  // A cycle program fills in tranches: before the later ones fill, that money is still cash, so only the
  // tranches bought by bar j float (scaled so that frac·(m − 1) is the program's real P/L).
  function markMult(t, j, close) {
    if (t.scale && j >= t.scale.idx) return (t.scale.w * t.scale.px + (1 - t.scale.w) * close) / t.entry;
    if (t.fills && t.fills.length > 1 && j < t.fills[t.fills.length - 1].idx) {
      let g = 0;
      for (const f of t.fills) if (f.idx <= j) g += f.w * (close / f.px - 1);
      return 1 + g / (t.frac || 1);
    }
    return close / t.entry;
  }

  const api = { markMult, barDt, detectAll, detectPivots, labelStructure, detectFVG, detectUnmitigated, detectLiquidity, detectLiqClusters, armOrder, pickTarget, simTrade, runQuant, walkStructure, aggregateHTF, computeHtfBias, atr, DEFAULTS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SMC = api;
})(typeof window !== 'undefined' ? window : globalThis);
