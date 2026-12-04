#!/usr/bin/env node
/*
 * signal-bot — buy/sell alerts that reach you with the browser closed, for every strategy on the
 * watchlist: Liquidity Breakout (liqbrk), BTC Cycle (cycle), Trend Follow (tsmom) and Turtle (donch).
 * Each watch item names its own strategy; all of them share the trading book's slots (note 5).
 *
 * Runs detector.js (the same engine the webapp uses — there is no second copy of the rules)
 * against freshly fetched Binance klines, compares the result to the state of the previous
 * run, and pushes a message only when the position actually FLIPS. No flip, no message.
 *
 * Two details that decide whether this works or just spams you:
 *
 *  1. THE FORMING CANDLE IS DROPPED. Binance returns the in-progress bar as the last element.
 *     The webapp keeps it (you want to see live price on a chart), but a bot must not: a
 *     breakout that is true mid-bar and false by the close would alert and then un-alert.
 *     Only bars whose closeTime has passed are fed to the engine.
 *
 *  2. STATE IS PERSISTED between runs (signals/state.json, committed by the workflow).
 *     Without it every run would re-announce a position opened days ago. On the FIRST run for
 *     a watch item the state is recorded silently — you are not told about history.
 *
 *  3. liqbrk's MARKET GATE needs BTC (enter only while BTC > its 50-day MA; the "+50% in 30 days
 *     leader" exception was removed in Nov 2026, as was any buy whose stop would sit more than 25%
 *     under the entry). BTC is fetched once per timeframe with 51 days of extra history so
 *     its MA is warm. If that fetch fails the watch items on that timeframe are SKIPPED with an
 *     error — an alert computed without the gate would be a trade the rules never take.
 *     It also SELLS HALF at +3R: that is its own alert ("TAKE HALF"), sent once per position.
 *
 *  5. THE TRADING BOOK (Oct 2026): 5 slots, a journal, and your Taken / Skipped answers. A slot is held
 *     by a position you marked Taken, or by one the bot alerted that you have not answered yet; Skipped
 *     frees it, and every slot frees at the strategy's own SELL. When all slots are held a new signal
 *     goes into signals/journal.json only — no alert. Competing signals in one run go to the stronger
 *     volume spike first. No money is stored anywhere in the repo (it is public): the bot counts slots,
 *     the web page turns them into dollars from a capital figure kept in the browser.
 *
 *  4. A RULES CHANGE re-baselines. State carries the rules version; when it differs, the new
 *     rules' view is recorded. An old position the new rules do not hold is released with one
 *     "rules updated" note instead of a fake SELL; a position the new rules hold that the old ones
 *     did not is announced like any first sighting (OPEN TRADE, marked "rules updated", through
 *     the book's slot rules), never as a fake BUY. When its journal id already belongs to a closed
 *     entry (the same entry candle, sold under the old rules) it is filed under that id + "|2",
 *     kept in state as `jid`, so the closed record is never overwritten.
 *     A POSITION OPENED UNDER THE OLD RULES IS STILL MANAGED TO ITS EXIT BY THEM (LEGACY below):
 *     the entry rules changed, the position is real money, so its TAKE HALF and SELL arrive as
 *     normal and the new rules take over when it closes. Only when the old rules cannot be
 *     replayed does the note say the old position is no longer followed, and its slot is freed.
 *
 * Channels are all optional and all additive; whichever secrets exist get used.
 *   NTFY_TOPIC (+ optional NTFY_SERVER)  — easiest phone push, no account
 *   TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID
 *   DISCORD_WEBHOOK
 *   GITHUB_TOKEN + GITHUB_REPOSITORY    — FALLBACK ONLY: opens an issue (GitHub's mobile app
 *                                         pushes it), and only when no channel above is set
 * With none set it prints to stdout and exits 0, which is also what --dry-run forces.
 *
 *   node scripts/signal-bot.js [--dry-run] [--selftest] [--ping]
 *                              [--state <path>] [--watch <path>] [--fixture <path>]
 *
 * --ping sends a test message through every configured channel and exits, so a new channel can
 * be verified immediately instead of waiting for a real trade.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const SMC = require(path.join(__dirname, '..', 'detector.js'));

const ROOT = path.join(__dirname, '..');
const ARGS = process.argv.slice(2);
const has = (f) => ARGS.includes(f);
const argOf = (f, d) => { const i = ARGS.indexOf(f); return i >= 0 && ARGS[i + 1] ? ARGS[i + 1] : d; };

const DRY = has('--dry-run') || has('--selftest');
const PING = has('--ping');   // send a test message through every configured channel, then exit
// --fixture replays saved candles instead of fetching: lets a scenario be reproduced exactly,
// which is how the buy/sell transitions are tested without a live market.
const FIXTURE = argOf('--fixture', null);
const SELFTEST = has('--selftest');
const STRAT_NAME = { liqbrk:'Liquidity Breakout', cycle:'BTC Cycle', tsmom:'Trend Follow', donch:'Turtle' };

const STATE_PATH = path.resolve(argOf('--state', path.join(ROOT, 'signals', 'state.json')));
const BOOK_PATH = path.resolve(argOf('--book', path.join(ROOT, 'signals', 'book.json')));
const JOURNAL_PATH = path.resolve(argOf('--journal', path.join(ROOT, 'signals', 'journal.json')));
const DECISIONS_PATH = path.resolve(argOf('--decisions', path.join(ROOT, 'signals', 'decisions.json')));
const WATCH_PATH = path.resolve(argOf('--watch', path.join(ROOT, 'signals', 'watchlist.json')));

const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return d; } };

const ENDPOINTS = ['https://api.binance.com', 'https://data-api.binance.vision'];
// 1M is the average month, for counting only: a monthly candle closes on the calendar (closeAt)
const TF_MS = { '15m': 9e5, '30m': 18e5, '1h': 36e5, '2h': 72e5, '4h': 144e5, '1d': 864e5, '1w': 6048e5, '1M': 2629746e3 };
// fewest closed candles a watch needs before it is read: 300, but 60 on weekly (a coin listed in 2021 has ~250 weeks)
// and 24 on monthly (two years, as in Compare; BTC has about 110 months)
const minBarsOf = (tf) => (tf === '1M' ? 24 : (TF_MS[tf] || 864e5) >= 6048e5 ? 60 : 300);
// bump a strategy's entry when ITS trading rules change, so stored positions are re-read under the new rules
// (note 4). Per strategy, so a change to one never makes every alert of another re-baseline.
const RULES = { liqbrk: 'liqbrk-2026-11-btc50-maxstop25-scale3R', cycle: 'cycle-2026-12-hold-wait-deep-clock' };
const rulesOf = (strat) => RULES[strat] || strat;
// Earlier rule sets the engine can still replay: the rules id a stored position carries -> the engine params that bring
// those rules back. A position opened under one of them is read with it until it closes (note 4).
const LEGACY = { 'liqbrk-2026-10-btc50-lead50-scale3R': { lbLeadPump: 0.5, lbMaxStop: 0 },
  // the cycle before its Dec 2026 rewrite (no position was open under it at the switch; kept for any opened since)
  'cycle-2026-10-daily-btcled-half1.85': { cycleHold: false, cycleWait: false, cycleDeep: false, cycleClock: false, cycleRsiCal: false } };
// Fallback only, for a state file with no _meta.lastRun yet. The real "fresh" test uses the time of the
// previous persisted run, because GitHub's scheduler runs late and irregularly (measured Oct 2026: a
// 2-hourly cron actually fired every 5-6 hours), so "the latest N candles" is not a safe proxy.
const RUN_EVERY_MS = 2 * 36e5;

// ---------- data ----------------------------------------------------------
async function fetchKlines(symbol, interval, total) {
  let out = [], endTime;
  while (out.length < total) {
    const limit = Math.min(1000, total - out.length);
    const qs = `symbol=${symbol}&interval=${interval}&limit=${limit}` + (endTime ? `&endTime=${endTime}` : '');
    let rows = null, err = null;
    for (const base of ENDPOINTS) {
      try {
        const r = await fetch(`${base}/api/v3/klines?${qs}`);
        if (!r.ok) { err = `${base} HTTP ${r.status}`; continue; }
        rows = await r.json(); break;
      } catch (e) { err = `${base}: ${e.message}`; }
    }
    if (!rows) throw new Error(err || 'fetch failed');
    if (!rows.length) break;
    out = rows.concat(out);
    endTime = rows[0][0] - 1;
    if (rows.length < limit) break;
  }
  const now = Date.now();
  const seen = new Set();
  return out
    .filter((k) => k[6] <= now)                       // CLOSED bars only — see note 1 above
    .map((k) => ({ time: Math.floor(k[0] / 1000), open: +k[1], high: +k[2], low: +k[3], close: +k[4], volume: +k[5] }))
    .filter((c) => !seen.has(c.time) && seen.add(c.time))
    .sort((a, b) => a.time - b.time);
}

// deterministic synthetic bars so the whole pipeline can be exercised with no network
function syntheticKlines(symbol, n, drift) {
  let seed = [...symbol].reduce((a, ch) => a + ch.charCodeAt(0), 0) || 1;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const out = []; let px = 10, t = Math.floor(Date.now() / 1000) - n * 7200;
  for (let i = 0; i < n; i++) {
    px *= 1 + drift + Math.sin(i / 150) * 0.006 + (rnd() - 0.5) * 0.035;
    const hi = px * (1 + rnd() * 0.02), lo = px * (1 - rnd() * 0.02);
    out.push({ time: t, open: px, high: hi, low: lo, close: px, volume: 400 + rnd() * 3000 });
    t += 7200;
  }
  return out;
}

// ---------- formatting ----------------------------------------------------
const fmtPx = (x) => x == null || !isFinite(x) ? '—'
  : x >= 1000 ? Math.round(x).toLocaleString() : x >= 1 ? x.toFixed(2) : x >= 0.01 ? x.toFixed(4) : x.toPrecision(3);
const fmtDay = (sec) => new Date(sec * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
const fmtDate = (sec) => new Date(sec * 1000).toISOString().slice(0, 10);
// candles are stamped with their OPEN time; a signal fills at the CLOSE, so that is the time a message names. A monthly
// candle closes on the 1st of the next month (UTC), not 30.44 days on.
const closeAt = (w, sec) => {
  if (w.tf !== '1M') return sec + (TF_MS[w.tf] || 864e5) / 1000;
  const d = new Date(sec * 1000);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / 1000;
};
// a lookback the rules count in days, as the engine reads it: on monthly candles a number of months, at least 2, so the
// Turtle's 20-day low is the 2-month low there (weekly candles stay close to the days: 20 days = 3 weeks)
const spanWord = (w, days) => (w.tf === '1M' ? `${Math.max(2, Math.round(days * 864e5 / TF_MS['1M']))}-month` : `${days}-day`);

function gateLine(lb) {
  const g = lb.btcGate;
  if (!g) return null;
  if (g.missing) return 'Market gate: BTC data missing — gate skipped';
  return g.btcOk ? `Market gate: BTC above its ${g.maDays}-day MA`
    : g.leadPump > 0 ? `Market gate: BTC below its ${g.maDays}-day MA — allowed as a 30-day leader (+${Math.round(g.leadPump * 100)}%)`
    : `Market gate: BTC below its ${g.maDays}-day MA`;
}
// A stop at or under zero can never be hit. It happens on monthly candles only (Nov 2026: 19 of 70 Turtle trades and
// 20 of 103 Trend Follow yardsticks on 16 coins, none on 1d or 1w): the 2×ATR averages 14 months, more than the price of a
// coin that fell hard. Such a trade has no 1R either, so the messages show % and the journal stores no R.
const hasStop = (trade) => !!trade && trade.stop > 0;
// how far under the entry a stop sits, said next to the level so the risk is read at a glance
const stopPct = (trade) => trade && trade.entry > 0 && isFinite(trade.stop) ? ` (${((1 - trade.stop / trade.entry) * 100).toFixed(1)}% under the entry)` : '';
// 2h vs 4h on the same coin (measured Oct 2026, 32 coins, full history, shipped rules): a 2h buy
// is followed by a 4h buy within 24h only 42% of the time, and 37% of 4h buys have no 2h buy before
// them — so 2h is a heads-up and 4h is the trade. 2h buys that a 4h buy followed averaged +4.9%,
// unconfirmed ones +1.7%: a 4h buy with a recent 2h buy is the strongest case.
// `pair` = { other: true if this coin is also watched on the other TF, recent2h: 2h bought ≤ 24h ago }
function pairLine(w, pair) {
  if (!pair || !pair.other) return null;
  if (w.tf === '2h') return 'Heads-up, not the trade: 42% of 2h buys turn into a 4h buy within 24h. Act on the 4h alert.';
  if (w.tf === '4h') return pair.recent2h ? 'Confirmed by a 2h buy in the last 24h — the strongest setup (2h buys a 4h buy followed averaged +4.9%, vs +1.7% without).'
    : 'No 2h buy before this one — still a valid 4h trade (37% of them come without warning).';
  return null;
}
// liqbrk sells its half at +3R and trails the rest; the cycle sells its half in the SELL ZONE (a close at
// 1.85 × the 200-day MA, a level that moves with the MA) or, on BTC since Dec 2026, by the halving clock, and
// holds the rest to the Pi-Cycle top or a 5-day break of the 40-week MA. The messages must say the rule of the
// strategy that actually fired.
const isCycle = (w) => (w.strategy || 'liqbrk') === 'cycle';
// the cycle's "N days under the 40-week MA" in the candles it is read on: days (4h and 1d are read as days), or weekly
// or monthly closes, where the engine turns the days into bars and keeps at least 2 (5 days = 2 weekly closes)
const cyRun = (w) => { const d = SMC.DEFAULTS.cyclePersist, ms = TF_MS[w.tf] || 864e5;
  return ms > 864e5 ? `${Math.max(2, Math.round(d * 864e5 / ms))} ${w.tf === '1M' ? 'monthly' : 'weekly'} closes` : `${d} days`; };
const halfWhy = (w, t) => !isCycle(w) ? '+3R' : t && t.scale && t.scale.clock
  ? 'halving clock: a close 15% under the high of the window 16–20 months after the halving' : 'sell zone: 1.85 × the 200-day MA';
const restRule = (w) => isCycle(w) ? `it rides to the Pi-Cycle top or ${cyRun(w)} under the 40-week MA`
  : 'stop as before, trail = close below the 1-day low';
const WHY = { STOP: 'stop hit', TRAIL: 'trailed out below the 1-day low', 'PI-TOP': 'Pi-Cycle top',
  'BTC-BEAR': 'BTC lost its 40-week MA (its bear signal)' };
const stratOf = (w) => w.strategy || 'liqbrk';
// every title names the strategy unless it is liqbrk (the original alerts, whose titles stay as they were),
// so two strategies on one coin can never be mistaken for each other
const tagOf = (w) => stratOf(w) === 'liqbrk' ? '' : ` · ${STRAT_NAME[stratOf(w)] || stratOf(w)}`;
// why a position closed, in the words of the strategy that closed it
function whyText(w, pool) {
  const s = stratOf(w);
  if (s === 'tsmom' && pool === 'TREND') return 'the trend broke (a close under the 200-day MA, or under the close 90 days back)';
  if (s === 'donch' && pool === 'TRAIL') return `closed below the ${spanWord(w, SMC.DEFAULTS.donchOut)} low`;
  if (s === 'cycle' && pool === 'TREND') return `${cyRun(w)} under the 40-week MA`;
  return WHY[pool] || String(pool || '').toLowerCase();
}
// what still ends the position: each strategy's own exit, with today's levels where the engine gives them
function exitLines(w, trade, advice, open) {
  const s = stratOf(w), q = (advice && advice.q) || {};
  if (s === 'cycle') return cycleLines(w, trade, advice);
  if (s === 'tsmom') return [
    `Exit          close under the ${q.maDays || 200}-day MA (now ${fmtPx(q.ma)})`,
    `              or under the close ${q.refDays || 90} days back (now ${fmtPx(q.ref)})`,
    'No stop: it holds until the trend breaks'];
  if (s === 'donch') return [
    hasStop(trade) ? `${open ? 'Stop         ' : 'Initial stop '} ${fmtPx(trade.stop)}${stopPct(trade)}`
      : 'No stop in effect: 2×ATR of these candles is more than the price',
    `Trail exit    close below the ${spanWord(w, q.outDays || SMC.DEFAULTS.donchOut)} low (now ${fmtPx(q.chanLow)})`];
  return [`${open ? 'Stop         ' : 'Initial stop '} ${fmtPx(trade.stop)}${stopPct(trade)}`];
}
// what a cycle entry still has to do: the tranche program, the hold (Dec 2026), the exit line, the halving clock (BTC),
// BTC's state for alts
function cycleLines(w, trade, advice) {
  const cy = advice && advice.cycle; if (!cy) return [];
  const p = cy.plan || {}, out = [], stop = `Stop          ${fmtPx(trade.stop)} (${p.stopMult || 0.65} × the 200-week MA)`;
  if (cy.mode === 'ACCUM') {
    const f = Math.round(trade.frac * 100);
    out.push(`Accumulation: buy ${f}% of the slot now${f < 80 ? `, 40% more on a recovery day under the 200-week MA ≈ ${fmtPx(p.bHi)}` : ''},`,
      `the rest when price reclaims the 40-week MA ≈ ${fmtPx(p.reserveTrig)} (no separate alert for those tranches)`, stop);
  } else if (cy.mode === 'HOLD' && p.holdUntil) {
    // a value-zone program rides out bear rallies: the 40-week exit waits for BTC's close above its old all-time high
    out.push(`Held through bear rallies until BTC closes above ${fmtPx(p.holdUntil)} (its all-time high`,
      `before this program); from then ${cyRun(w)} under the 40-week MA ends it`, stop);
  } else out.push(`Exit          ${cyRun(w)} under the 40-week line ≈ ${fmtPx(0.97 * p.trendLine)}`);
  const ck = cy.clock;                                      // BTC only: the window 16–20 months after a halving
  if (ck && !trade.scale) out.push(ck.active ? `Halving clock: half is sold on a close under ${fmtPx(ck.line)} (15% under this window's high)`
    : `Halving clock: from ${fmtDate(ck.from)} to ${fmtDate(ck.to)} half is sold on a close 15% under that window's high`);
  if (cy.btc && !cy.btc.self) out.push(cy.btc.missing ? 'BTC daily data missing — NOT gated on BTC\'s cycle'
    : `BTC: ${cy.btc.bull ? 'above' : 'below'} its 40-week MA${cy.btc.zone2 ? ', in its buy zone' : ''}`);
  return out;
}
// "Slot 2 of 5 — put 20% of your capital in" — the book's sizing rule, said where it is acted on
const slotText = (slot) => slot ? `Slot ${slot.slot} of ${slot.N} — put ${Math.round(100 / slot.N)}% of your capital in · tap Taken or Skipped in the app` : null;
function buyMessage(w, c, trade, advice, btcReg, pair, slot) {
  const lb = advice.lb || {};
  const coin = w.symbol.replace(/USDT$/, '');
  const name = STRAT_NAME[w.strategy || 'liqbrk'] || (w.strategy || 'liqbrk');
  const tag = pair && pair.other ? (w.tf === '2h' ? '  (heads-up)' : w.tf === '4h' ? '  (trade)' : '') : '';
  return {
    title: `BUY ${coin} ${w.tf}${tagOf(w)}${tag}`,
    body: [
      ...(pairLine(w, pair) ? [pairLine(w, pair), ''] : []),
      ...(slot ? [slotText(slot), ''] : []),
      `${name} triggered at ${fmtPx(trade.entry)}`,
      `Bar closed ${fmtDay(closeAt(w, c[trade.entryIdx].time))}`,
      ``,
      ...exitLines(w, trade, advice, false),
      trade.tp ? `Take half     at ${isCycle(w) ? '≈ ' : ''}${fmtPx(trade.tp)} (${isCycle(w) ? halfWhy(w) : `+${lb.scaleR || 3}R`}) — separate alert when hit` : null,
      lb.trailLow ? `Trail exit    close below ${fmtPx(lb.trailLow)} (1-day low)` : null,
      lb.breakHigh ? `Took the pool above ${fmtPx(lb.breakHigh)} on ${lb.relVol}x volume` : null,
      gateLine(lb),
      btcReg ? `` : null,                  // drop the separator too, or the message ends blank
      // The regime that matters is BTC's own 200d MA — pooled across 10 symbols it separates
      // PF 1.71 from 1.00 (ALGORITHM.md). A coin's own MA was never shown to do that, so this
      // line is BTC's read or it is omitted; labelling the coin's own regime "BTC" was a lie.
      btcReg ? `BTC regime: ${btcReg}${btcReg === 'BEAR' ? ' — the system is weakest here, size down' : ''}` : null,
    ].filter((x) => x !== null).join('\n'),   // '' is a deliberate blank line, don't filter it out
    tag: 'buy',
  };
}
function sellMessage(w, c, trade, slotLine) {
  const coin = w.symbol.replace(/USDT$/, '');
  const pc = (trade.exitPrice / trade.entry - 1) * 100;
  const name = STRAT_NAME[w.strategy || 'liqbrk'] || (w.strategy || 'liqbrk');
  const why = whyText(w, trade.targetPool);
  const rest = trade.exitRest != null ? trade.exitRest : trade.exitPrice;
  return {
    title: `SELL ${coin} ${w.tf}${tagOf(w)}  ${pc >= 0 ? '+' : ''}${pc.toFixed(1)}%`,
    body: [
      `${name} exited ${trade.scale ? 'the remaining half ' : ''}at ${fmtPx(rest)} — ${why}`,
      `Bar closed ${fmtDay(closeAt(w, c[trade.exitIdx].time))}`,
      ``,
      `Entered ${fmtPx(trade.entry)} on ${fmtDay(closeAt(w, c[trade.entryIdx].time))}`,
      trade.scale ? `First half sold at ${fmtPx(trade.scale.px)} on ${fmtDay(closeAt(w, c[trade.scale.idx].time))}` : null,
      `Result  ${pc >= 0 ? '+' : ''}${pc.toFixed(1)}%${stratOf(w) === 'tsmom' || !hasStop(trade) ? '' : `  (${trade.rr >= 0 ? '+' : ''}${trade.rr}R)`}${trade.scale ? ' — both halves' : ''}`,
      slotLine ? `` : null,
      slotLine || null,
    ].filter((x) => x !== null).join('\n'),
    tag: pc >= 0 ? 'win' : 'loss',
  };
}

function halfMessage(w, c, trade, slotLine) {
  const coin = w.symbol.replace(/USDT$/, '');
  const pc = (trade.scale.px / trade.entry - 1) * 100;
  return {
    title: `TAKE HALF ${coin} ${w.tf}${tagOf(w)}  +${pc.toFixed(1)}%`,
    body: [
      `Sell half at ${fmtPx(trade.scale.px)} (${halfWhy(w, trade)} reached)`,
      `Bar closed ${fmtDay(closeAt(w, c[trade.scale.idx].time))}`,
      ``,
      `Entered ${fmtPx(trade.entry)} on ${fmtDay(closeAt(w, c[trade.entryIdx].time))}`,
      isCycle(w) ? `The other half stays on: ${restRule(w)}` : `The other half stays on: stop ${fmtPx(trade.stop)}, trail = close below the 1-day low`,
      ...(slotLine ? ['', slotLine] : []),
    ].join('\n'),
    tag: 'win',
  };
}
// A position the bot never announced (it was already open when the coin was added, or when the alert
// was set up). Sent ONCE so no open trade is ever silent — framed as late, not as a fresh BUY.
// `rules`: announced because a rules change made the coin long (note 4), not because the bot just found it
function openMessage(w, c, trade, advice, slot, rules) {
  const lb = (advice && advice.lb) || {};
  const coin = w.symbol.replace(/USDT$/, '');
  const now = c[c.length - 1].close, R = trade.entry - trade.stop, inR = R > 0 ? (now - trade.entry) / R : 0;
  // from the entry candle's close to now (it counted open to open, which on monthly said "30 days" for 49)
  const hrs = Math.max(0, Date.now() / 1000 - closeAt(w, c[trade.entryIdx].time)) / 3600;
  const ago = hrs >= 48 ? `${Math.round(hrs / 24)} days` : `${Math.round(hrs)} hours`;
  const pc = (now / trade.entry - 1) * 100;
  return {
    title: `OPEN TRADE ${coin} ${w.tf}${tagOf(w)}  ${pc >= 0 ? '+' : ''}${pc.toFixed(1)}% (${rules ? 'rules updated' : 'started before this alert'})`,
    body: [
      ...(rules ? [...rulesLines(w), 'Under the old rules this coin was flat; under the new ones it is held:', ''] : []),
      ...(slot ? [slotText(slot), ''] : []),
      `${STRAT_NAME[w.strategy || 'liqbrk'] || w.strategy} has been long since ${fmtDay(closeAt(w, c[trade.entryIdx].time))} (${ago} ago)`,
      // the bot reads closed candles: on a weekly or monthly watch the last close can be weeks old, so it says so
      `Entry ${fmtPx(trade.entry)} · ${w.tf === '1w' || w.tf === '1M' ? 'last close' : 'now'} ${fmtPx(now)}` + (hasStop(trade) ? ` (${inR >= 0 ? '+' : ''}${inR.toFixed(1)}R)` : ''),
      ``,
      ...exitLines(w, trade, advice, true),
      trade.scale ? `Half already sold at ${fmtPx(trade.scale.px)}` : trade.tp ? `Take half     at ${isCycle(w) ? '≈ ' : ''}${fmtPx(trade.tp)} (${halfWhy(w)})` : null,
      lb.trailLow ? `Trail exit    close below ${fmtPx(lb.trailLow)} (1-day low)` : null,
      ``,
      !hasStop(trade) ? (pc <= 0 ? 'No stop in effect, so no 1R to measure by: price is at or under the system\'s entry, so joining now costs no more than its own trade.'
                                 : `No stop in effect, so no 1R to measure by: joining now buys ${pc.toFixed(1)}% above the system's entry; usually better to wait for the next BUY.`)
      : inR <= 1 ? 'Still within 1R of the entry — joining now is close to the system\'s own trade.'
               : 'Already well past the entry — joining now takes more risk than the system did; usually better to wait for the next BUY.',
      stratOf(w) === 'tsmom' || stratOf(w) === 'donch' ? 'You will get the SELL for this position as normal.'
        : 'You will get TAKE HALF / SELL for this position as normal.',
    ].filter((x) => x !== null).join('\n'),
    tag: 'buy',
  };
}
// what changed, in each strategy's words (the latest change of each)
function rulesLines(w) {
  return isCycle(w) ? ['BTC Cycle was rewritten (Dec 2026):',
    '• a value-zone program is held through bear rallies until BTC closes above its',
    '  old all-time high (before, the first 40-week break sold it)',
    '• its stop is 0.5 × the 200-week MA (was 0.65 ×); the deep tranche has no floor',
    '• no trend buys after a cycle top until BTC is back in its value zone or a year passes',
    '• on BTC, half is sold 16–20 months after a halving, on a close 15% under that window\'s high']
    : stratOf(w) === 'liqbrk' ? ['Liquidity Breakout no longer buys while BTC is under its 50-day MA (the "+50% in 30 days"',
      'exception is gone), and skips a buy whose stop would be more than 25% under the entry.']
    : [`${STRAT_NAME[stratOf(w)] || stratOf(w)}'s rules changed (see ALGORITHM.md).`];
}
// `dropped` = the old rules' position was in your book and can no longer be followed (its rules cannot be replayed).
// `skip` = a position the new rules hold that got no slot (why), so it is in the journal only.
function rulesMessage(w, cur, dropped, skip) {
  const coin = w.symbol.replace(/USDT$/, '');
  return {
    title: `Rules updated — ${coin} ${w.tf}${tagOf(w)}`,
    body: [
      ...rulesLines(w),
      '',
      cur.inPosition ? `Under the new rules this coin is LONG since ${fmtDay(closeAt(w, cur.entryTime))}.`
        : 'Under the new rules this coin is FLAT — the old rules had it long.',
      ...(dropped ? ['The bot no longer follows the old position: its exit is yours to manage. Its slot is freed.']
        : ['No trade happened just now; this only re-reads the position.']),
      ...(skip ? [`Journal only, no slot: ${skip}.`] : []),
    ].join('\n'),
    tag: 'win',
  };
}

// ---------- channels ------------------------------------------------------
async function post(url, opts, label) {
  try {
    const r = await fetch(url, opts);
    if (!r.ok) console.error(`  ${label}: HTTP ${r.status} ${(await r.text()).slice(0, 120)}`);
    else console.log(`  ${label}: sent`);
  } catch (e) { console.error(`  ${label}: ${e.message}`); }
}
async function notify(msg) {
  const E = process.env;
  console.log(`\n=== ${msg.title} ===\n${msg.body}\n`);
  if (DRY) { console.log('  (dry run — nothing sent)'); return; }
  let any = false;
  if (E.NTFY_TOPIC) {
    any = true;
    await post(`${E.NTFY_SERVER || 'https://ntfy.sh'}/${E.NTFY_TOPIC}`,
      { method: 'POST', headers: { Title: msg.title, Priority: msg.tag === 'buy' ? 'high' : 'default',
        Tags: msg.tag === 'buy' ? 'green_circle' : msg.tag === 'win' ? 'white_check_mark' : 'red_circle' },
        body: msg.body }, 'ntfy');
  }
  if (E.TELEGRAM_BOT_TOKEN && E.TELEGRAM_CHAT_ID) {
    any = true;
    await post(`https://api.telegram.org/bot${E.TELEGRAM_BOT_TOKEN}/sendMessage`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: E.TELEGRAM_CHAT_ID, text: `*${msg.title}*\n\`\`\`\n${msg.body}\n\`\`\``, parse_mode: 'Markdown' }) },
      'telegram');
  }
  if (E.DISCORD_WEBHOOK) {
    any = true;
    await post(E.DISCORD_WEBHOOK, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: `**${msg.title}**\n\`\`\`\n${msg.body}\n\`\`\`` }) }, 'discord');
  }
  // GitHub issues are the FALLBACK, not a parallel channel: once a real one is configured,
  // opening an issue per signal just leaves a pile of tickets to close.
  if (!any && E.GITHUB_TOKEN && E.GITHUB_REPOSITORY) {
    any = true;
    await post(`https://api.github.com/repos/${E.GITHUB_REPOSITORY}/issues`,
      { method: 'POST', headers: { Authorization: `Bearer ${E.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json' },
        body: JSON.stringify({ title: msg.title, body: '```\n' + msg.body + '\n```', labels: ['signal'] }) },
      'github issue');
  }
  if (!any) console.log('  (no channel configured — see signals/README.md)');
}

// ---------- main ----------------------------------------------------------
(async () => {
  if (PING) {
    await notify({ title: 'ScreenerPro signal bot connected',
      body: ['This is a test message — no trade has happened.',
             '',
             'If you can read this, alerts will reach you here when a',
             'strategy on your alert list opens or closes a position.',
             `Sent ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`].join('\n'),
      tag: 'win' });
    return;
  }
  const watch = readJSON(WATCH_PATH, null);
  if (!watch || !Array.isArray(watch.watch) || !watch.watch.length) {
    console.error(`no watchlist at ${WATCH_PATH}`); process.exit(1);
  }
  const state = readJSON(STATE_PATH, {});
  let changed = false, alerts = 0;

  // One extra fetch per run buys a regime line that is actually BTC's.
  const btcRegime = async (tf) => {
    if (SELFTEST || FIXTURE) return null;
    try {
      const c = await fetchKlines('BTCUSDT', tf, 2500);
      const r = SMC.detectAll(c, { strategy: 'liqbrk', longOnly: true, useLiq: false });
      return ((r.advice || {}).regime || {}).state || null;
    } catch (e) { return null; }              // a missing regime line beats a wrong one
  };
  const regimeByTf = {};

  // BTC for liqbrk's market gate — one fetch per timeframe, deep enough for the 50-day MA
  const btcByTf = {};
  const btcFor = async (tf, bars) => {
    if (SELFTEST || FIXTURE) return null;      // offline modes run with the gate skipped (flagged)
    const extra = Math.ceil(51 * 86400e3 / (TF_MS[tf] || 864e5));
    const want = bars + extra;
    const hit = btcByTf[tf];
    if (hit && hit.bars >= want) return hit.c;
    const c = await fetchKlines('BTCUSDT', tf, want);   // throws -> caller skips the item
    btcByTf[tf] = { bars: want, c };
    return c;
  };

  // BTC DAILY, all history, for the cycle's BTC-led rules on alts (BTC's buy zone needs its 200-week MA)
  let btcDaily = null;
  const btcDailyFor = async () => {
    if (SELFTEST || FIXTURE) return null;      // offline modes: the gate is open and the result says so
    if (!btcDaily) btcDaily = await fetchKlines('BTCUSDT', '1d', 4000);   // throws -> caller skips the item
    return btcDaily;
  };

  // 2h before 4h, so a 4h buy can see whether the same coin's 2h bought first (pairLine)
  const TF_RANK = { '15m': 0, '30m': 1, '1h': 2, '2h': 3, '4h': 4, '1d': 5, '1w': 6, '1M': 7 };
  const items = watch.watch.slice().sort((a, b) => (TF_RANK[a.tf] ?? 9) - (TF_RANK[b.tf] ?? 9));
  const pairOf = (w, entryTime) => {
    const strat = w.strategy || 'liqbrk', otherTf = w.tf === '2h' ? '4h' : w.tf === '4h' ? '2h' : null;
    if (!otherTf || strat !== 'liqbrk') return null;           // the 2h/4h figures were measured for liqbrk only
    const other = items.some((x) => x.symbol === w.symbol && x.tf === otherTf && (x.strategy || 'liqbrk') === strat);
    const s2 = state[`${w.symbol}|2h|${strat}`];
    // compare CLOSE times: a 2h and a 4h signal on the same closing moment count as "with", not "before"
    const gap = s2 && s2.lastEntry && entryTime ? (entryTime + 4 * 3600) - (s2.lastEntry + 2 * 3600) : null;
    return { other, recent2h: gap != null && gap >= 0 && gap <= 24 * 3600 };
  };

  // the book (note 5), read before the coins: a position is filed under a journal id that no closed entry holds
  const book = readJSON(BOOK_PATH, {});
  const N = Math.max(1, Math.round(+book.slots || 5));
  const journal = readJSON(JOURNAL_PATH, {});
  const entries = Array.isArray(journal.entries) ? journal.entries : [];
  const decisions = readJSON(DECISIONS_PATH, {}) || {};
  const J = new Map(entries.map((e) => [e.id, e]));
  // liqbrk keeps SYMBOL|tf|entryBar (every existing entry and answer uses it); the other strategies add their name,
  // so two strategies entering one coin on the same candle never share a journal entry or an answer
  const natId = (w, c, t) => `${w.symbol}|${w.tf}|${c[t.entryIdx].time}` + (stratOf(w) === 'liqbrk' ? '' : `|${stratOf(w)}`);

  // Signals found while reading the coins. Nothing is sent from inside the loop: slots are handed out
  // only after every coin has been read, so exits free their slots first and competing BUYs are ranked.
  const queue = [], openNow = [];
  for (const w of items) {
    const key = `${w.symbol}|${w.tf}|${w.strategy || 'liqbrk'}`;
    try {
      const bars = w.bars || 4500;
      let c = FIXTURE ? readJSON(path.resolve(FIXTURE), [])
              : SELFTEST ? syntheticKlines(w.symbol, bars, w.__drift != null ? w.__drift : 0.0015)
              : await fetchKlines(w.symbol, w.tf, bars);
      const strat = w.strategy || 'liqbrk';
      // the cycle is a DAILY system (detector.js aggregates intraday bars to days): act on finished days only,
      // the same rule as dropping the forming candle — here the candle that can still change is the day
      if (strat === 'cycle' && (TF_MS[w.tf] || 864e5) < 864e5 && c.length) {
        const end = c[c.length - 1].time + TF_MS[w.tf] / 1000, today = Math.floor(end / 86400) * 86400;
        if (end !== today) c = c.filter((x) => x.time < today);
      }
      if (c.length < minBarsOf(w.tf)) { console.log(`${key}: only ${c.length} closed bars — skipped`); continue; }

      let btc = null, btcD;
      if (strat === 'liqbrk') {
        try { btc = w.symbol === 'BTCUSDT' ? c : await btcFor(w.tf, bars); }
        catch (e) { throw new Error(`BTC fetch failed (${e.message}) — skipped, the market gate cannot be checked`); }
      }
      if (strat === 'cycle') {
        try { btcD = w.symbol === 'BTCUSDT' ? 'self' : await btcDailyFor(); }
        catch (e) { throw new Error(`BTC daily fetch failed (${e.message}) — skipped, the cycle's BTC rules cannot be checked`); }
      }
      const detect = (extra) => SMC.detectAll(c, { strategy: strat, longOnly: true, useLiq: false, btc, btcD, ...extra });
      let res = detect();
      if (!res.advice) {                      // runQuant bailed: fewer bars than the warm-up needs
        console.error(`${key}: ${c.length} bars is below the strategy's warm-up — this watch can `
          + `NEVER fire. Raise "bars" in the watchlist.`);
        process.exitCode = 1;
        continue;
      }
      const prev = state[key];
      // note 4: a position opened under earlier rules is read with THOSE rules until it closes. legTrade = that
      // position in the old rules' replay (null when the rules are current, unknown, or no longer show it).
      const legId = prev && prev.inPosition ? (prev.legacy || (prev.rules !== rulesOf(strat) ? prev.rules : null)) : null;
      let legTrade = null;
      if (legId && LEGACY[legId]) {
        const old = detect(LEGACY[legId]);
        legTrade = (old.advice && old.trades.find((t) => c[t.entryIdx].time === prev.entryTime)) || null;
        if (legTrade && legTrade.outcome === 'open') res = old;   // still open: its levels, half and trail come from its own rules
      }
      const legOpen = !!(legTrade && legTrade.outcome === 'open');
      const open = res.trades.filter((t) => t.outcome === 'open').slice(-1)[0] || null;
      const closed = res.trades.filter((t) => t.outcome !== 'open');
      // a legacy position that has closed is the trade this run reports; the new rules read the coin from here on
      const last = legTrade && !legOpen ? legTrade : closed.length ? closed[closed.length - 1] : null;
      const cur = { inPosition: !!open, entryTime: open ? c[open.entryIdx].time : null,
                    scaled: !!(open && open.scale), lastBar: c[c.length - 1].time, rules: rulesOf(strat),
                    lastEntry: res.trades.length ? c[res.trades[res.trades.length - 1].entryIdx].time : null,
                    ...(legOpen ? { legacy: legId } : {}) };
      // with the old position found in its own rules' replay, the normal branches below handle it (holding, half,
      // sell); the re-baseline branch is for everything else
      const rulesChanged = prev && prev.rules !== rulesOf(strat) && !legTrade;
      // the journal id of the open position (note 4): kept from state while it lasts; a new one whose natural id already
      // belongs to a CLOSED or dropped entry (the same entry candle, sold under earlier rules: BTC's Mar 2026 cycle program,
      // sold in Nov 2026 and held under the Dec 2026 rules) gets |2, |3…, so its SELL can never overwrite that record
      const sameOpen = !!(open && prev && prev.inPosition && prev.entryTime === cur.entryTime);
      if (sameOpen && prev.jid) cur.jid = prev.jid;
      else if (open && !sameOpen) {
        const nat = natId(w, c, open), e0 = J.get(nat);
        if (e0 && (e0.status === 'closed' || e0.status === 'dropped')) { let k = 2; while (J.has(`${nat}|${k}`)) k++; cur.jid = `${nat}|${k}`; }
      }
      // a closed trade is filed where its position was: the stored id when it is that position
      const jidOf = (t) => !t ? undefined : t === open ? cur.jid
        : prev && prev.jid && c[t.entryIdx].time === prev.entryTime ? prev.jid : undefined;
      if (legTrade) console.log(`${key}: position from ${fmtDay(closeAt(w, prev.entryTime))} was opened under earlier rules — ${legOpen ? 'still managed by them' : 'it has closed, the current rules take over'}`);
      // "fresh" = entered on a candle that closed after the previous persisted run, i.e. a signal no run
      // has been able to report yet. `noted` = this exact position has been journaled (BUY or OPEN TRADE).
      const lastRun = state._meta && state._meta.lastRun;
      const isFresh = (o) => !!o && (lastRun ? closeAt(w, c[o.entryIdx].time) > lastRun
        : o.entryIdx >= c.length - Math.max(1, Math.ceil(RUN_EVERY_MS / (TF_MS[w.tf] || RUN_EVERY_MS))));
      let noted = !!(cur.inPosition && prev && prev.noted && prev.entryTime === cur.entryTime);
      // relative volume of the signal candle — how competing BUYs are ranked for the last free slot
      const strengthOf = (t) => { const i = t.entryIdx; let sum = 0, k = 0;
        for (let j = Math.max(0, i - 5); j <= i; j++) { sum += c[j].volume || 0; k++; }
        return sum > 0 ? (c[i].volume || 0) / (sum / k) : 1; };
      const ctx = { w, c, key, advice: res.advice };
      const ev = (kind, trade, extra) => queue.push({ kind, trade, jid: jidOf(trade), strength: trade ? strengthOf(trade) : 0, ...ctx, ...extra });

      // A STALE entry is as bad as no entry. Drop a coin from the watchlist, re-add it a month
      // later, and its old state is still here — comparing against it would announce a trade that
      // opened and maybe closed while nobody was watching. Treat a long gap as a fresh baseline.
      // 7 days, not "10 bars": on a 2h watch 10 bars is 20 hours, and a GitHub scheduler gap or
      // a short run of failed jobs would silently swallow a real flip. The case this guards
      // against — a coin removed and re-added — is a weeks-long gap, so give it weeks of room.
      // On monthly the next candle is 28-31 days on: that is one step, not a gap.
      const stale = prev && (cur.lastBar - prev.lastBar) > (w.tf === '1M' ? 31 : 7) * 86400;

      if (prev && !stale && rulesChanged) {
        // note 4: re-read under the new rules; speak only if the position changed. An old position the new rules don't
        // hold is released ('rules'); one the new rules hold that the old ones didn't is announced like a first sighting
        // (a fresh entry as a BUY, an older one as OPEN TRADE marked as a rules change), through the book's slot rules.
        console.log(`${key}: rules changed — re-baselined (${cur.inPosition ? 'long' : 'flat'} under the new rules)`);
        if (prev.inPosition && !sameOpen) ev('rules', null, { cur, prev });
        if (open && !sameOpen) { if (isFresh(open)) ev('buy', open); else ev('open', open, { rules: true }); noted = true; }
      } else if (!prev || stale) {
        // First sighting. History stays quiet (no SELL for a trade that closed before you watched),
        // but an OPEN position is always journaled: a FRESH entry as a normal BUY (add a coin at 10:30,
        // its breakout closes at 12:00, the next run still says BUY), an older one as OPEN TRADE.
        const gapDays = stale ? ((cur.lastBar - prev.lastBar) / 86400).toFixed(0) : null;
        const fresh = isFresh(open);
        console.log(`${key}: ${stale ? `stale by ${gapDays}d — re-baselined` : 'first run — baseline recorded'}`
          + ` (${cur.inPosition ? (fresh ? 'fresh entry — BUY' : 'already long — OPEN TRADE') : 'flat'})`);
        if (fresh) { ev('buy', open); noted = true; }
        else if (open) { ev('open', open); noted = true; }
      } else if (prev.inPosition && !cur.inPosition) {
        // the half may have been taken AND the rest closed between two runs: say both
        if (last && last.scale && !prev.scaled) ev('half', last);
        if (last) ev('sell', last);
      } else if (!prev.inPosition && cur.inPosition) {
        ev('buy', open); if (open.scale) ev('half', open);
        noted = true;
      } else if (prev.inPosition && cur.inPosition && prev.entryTime !== cur.entryTime) {
        // a close and a re-entry both landed between two runs — report both, in order
        if (last && last.scale && !prev.scaled) ev('half', last);
        if (last) ev('sell', last);
        // the re-entry is fresh by construction, except after a legacy position: the current rules may have entered
        // while it was still open, and an old entry is an OPEN TRADE note, never a BUY
        if (isFresh(open)) { ev('buy', open); if (open.scale) ev('half', open); } else ev('open', open);
        noted = true;
      } else if (cur.inPosition && !noted) {
        // a position recorded silently before OPEN TRADE notes existed — journal it once
        ev('open', open); noted = true;
      } else if (prev.inPosition && cur.inPosition && !prev.scaled && cur.scaled) {
        ev('half', open);
      } else {
        console.log(`${key}: no change (${cur.inPosition ? 'holding' : 'flat'})`);
      }
      if (open) openNow.push({ ...ctx, trade: open, jid: cur.jid });
      cur.noted = noted;
      if (!prev || stale || rulesChanged || prev.inPosition !== cur.inPosition || prev.entryTime !== cur.entryTime
          || !!prev.scaled !== cur.scaled || prev.lastBar !== cur.lastBar || !!prev.noted !== noted
          || prev.rules !== cur.rules || (prev.legacy || null) !== (cur.legacy || null) || (prev.jid || null) !== (cur.jid || null)) {
        state[key] = cur; changed = true;
      }
    } catch (e) {
      console.error(`${key}: ${e.message}`);
      process.exitCode = 1;                       // a failed fetch must not look like "no signal"
    }
  }

  // ---------- the trading book: slots, journal, your answers (note 5) ----------
  let jChanged = false;
  const answer = (e) => (decisions[e.id] && decisions[e.id].d) || null;
  // held = Taken, or alerted and not answered yet (never over-allocates while you are away)
  const holds = (e) => (e.status === 'open' || e.status === 'half') && (answer(e) === 'taken' || (e.alerted && !answer(e)));
  const used = () => [...J.values()].filter(holds).length;
  // the position's journal id: the one kept in state (note 4), else its natural id
  const idOf = (x) => x.jid || natId(x.w, x.c, x.trade);
  const newEntry = (x, late) => ({ id: idOf(x), symbol: x.w.symbol, tf: x.w.tf, strategy: x.w.strategy || 'liqbrk',
    signalTime: closeAt(x.w, x.c[x.trade.entryIdx].time), entry: x.trade.entry, stop: x.trade.stop,
    tp: x.trade.scaleTarget || x.trade.tp || null, status: 'open', scale: null, late: !!late, alerted: false, skip: null,
    exit: null, exitRest: null, exitTime: null, ret: null, R: null, why: null, logged: Math.floor(Date.now() / 1000) });
  const applyScale = (e, x) => {
    const t = x.trade; if (!t.scale || e.scale) return false;
    e.scale = { time: closeAt(x.w, x.c[t.scale.idx].time), px: t.scale.px }; if (e.status === 'open') e.status = 'half'; return true;
  };
  const applyClose = (e, x) => {
    const t = x.trade; applyScale(e, x);
    Object.assign(e, { status: 'closed', exit: t.exitPrice, exitRest: t.exitRest != null ? t.exitRest : t.exitPrice,
      exitTime: closeAt(x.w, x.c[t.exitIdx].time), ret: t.exitPrice / t.entry * (1 - 0.001) / (1 + 0.001) - 1, R: hasStop(t) ? t.rr : null, why: t.targetPool });
  };
  const inUse = () => `${used()} of ${N} slots in use`;

  // 1) exits first — they free slots. You hear about a position only if it is in your book.
  const lateHalves = [];
  for (const x of queue.filter((q) => q.kind === 'sell' || q.kind === 'half')) {
    let e = J.get(idOf(x));
    if (!e) {
      if (x.kind === 'half') { lateHalves.push(x); continue; }
      e = newEntry(x, true); e.skip = 'opened before the journal'; J.set(e.id, e);
    }
    const wasHeld = holds(e);
    if (x.kind === 'half' ? !applyScale(e, x) : (applyClose(e, x), false)) continue;
    jChanged = true;
    if (wasHeld) {
      await notify(x.kind === 'half' ? halfMessage(x.w, x.c, x.trade, `Slot still held — ${inUse()}`)
                                     : sellMessage(x.w, x.c, x.trade, `Slot freed — ${inUse()}`));
      alerts++;
    } else console.log(`${x.key}: ${x.kind.toUpperCase()} — journal only (${answer(e) === 'skipped' ? 'you skipped it' : 'not in your book'})`);
  }
  // 2) rules notes (rare, informational). When the old rules were long and could not be replayed (LEGACY has no entry
  //    for them, or their replay no longer shows the position), the journal entry can never get a SELL: release it,
  //    like a coin removed from the watchlist, and say so if it was in your book.
  for (const x of queue.filter((q) => q.kind === 'rules')) {
    let dropped = false;
    // queued only when the new rules do not hold the old position (flat, or long from another candle)
    if (x.prev && x.prev.inPosition) {
      const e = J.get(x.prev.jid || `${x.w.symbol}|${x.w.tf}|${x.prev.entryTime}` + (stratOf(x.w) === 'liqbrk' ? '' : `|${stratOf(x.w)}`));
      if (e && (e.status === 'open' || e.status === 'half')) {
        dropped = holds(e);
        Object.assign(e, { status: 'dropped', why: 'rules changed', exitTime: Math.floor(Date.now() / 1000) }); jChanged = true;
      }
    }
    await notify(rulesMessage(x.w, x.cur, dropped)); alerts++;
  }
  // 3) new positions, strongest volume spike first, while slots last
  for (const x of queue.filter((q) => q.kind === 'buy' || q.kind === 'open').sort((a, b) => b.strength - a.strength)) {
    const id = idOf(x);
    if (J.has(id)) continue;                                  // already journaled (a re-run)
    const e = newEntry(x, x.kind === 'open'); applyScale(e, x);
    const t = x.trade, now = x.c[x.c.length - 1].close, R = t.entry - t.stop;
    // with no stop in effect there is no 1R: a late note takes a slot only at or under the system's own entry
    const nearEntry = x.kind === 'buy' || (hasStop(t) ? R > 0 && (now - t.entry) / R <= 1 : now <= t.entry);
    const free = N - used();
    J.set(id, e); jChanged = true;
    if (free > 0 && nearEntry) {
      e.alerted = true;
      const slot = { slot: used(), N };
      if (x.kind === 'buy') {
        // BTC's regime is its 200-day MA; monthly candles are too few for the read (liqbrk's warm-up), so weekly stands in
        if (!(x.w.tf in regimeByTf)) regimeByTf[x.w.tf] = await btcRegime(x.w.tf === '1M' ? '1w' : x.w.tf);
        await notify(buyMessage(x.w, x.c, t, x.advice, regimeByTf[x.w.tf], pairOf(x.w, x.c[t.entryIdx].time), slot));
      } else await notify(openMessage(x.w, x.c, t, x.advice, slot, x.rules));
      alerts++;
    } else {
      e.skip = free <= 0 ? 'no free slot' : hasStop(t) ? 'already past 1R when first seen' : 'above the entry with no stop in effect when first seen';
      console.log(`${x.key}: ${x.kind.toUpperCase()} — journal only (${e.skip}; ${inUse()})`);
      // a rules change is always said once, even when its position gets no slot
      if (x.rules) { await notify(rulesMessage(x.w, { inPosition: true, entryTime: x.c[t.entryIdx].time }, false, e.skip)); alerts++; }
    }
  }
  // 4) a position bought AND half-sold between two runs: its TAKE HALF follows its BUY
  for (const x of lateHalves) {
    const e = J.get(idOf(x)); if (!e) continue;
    applyScale(e, x); jChanged = true;
    if (holds(e)) { await notify(halfMessage(x.w, x.c, x.trade, `Slot still held — ${inUse()}`)); alerts++; }
  }
  // 5) every open position has an entry (seeds the journal on its first run; journal only)
  for (const x of openNow) {
    if (J.has(idOf(x))) continue;
    const e = newEntry(x, true); applyScale(e, x); e.skip = 'opened before the journal';
    J.set(e.id, e); jChanged = true;
  }
  // 6) a coin removed from the watchlist can never SELL — release its slot instead of holding it forever
  const listed = new Set(items.map((w) => `${w.symbol}|${w.tf}|${stratOf(w)}`));
  for (const e of J.values()) {
    if ((e.status === 'open' || e.status === 'half') && !listed.has(`${e.symbol}|${e.tf}|${e.strategy || 'liqbrk'}`)) {
      Object.assign(e, { status: 'dropped', why: 'removed from the watchlist', exitTime: Math.floor(Date.now() / 1000) });
      jChanged = true;
    }
  }
  if (jChanged && !DRY) {
    const list = [...J.values()].sort((a, b) => a.signalTime - b.signalTime);
    fs.mkdirSync(path.dirname(JOURNAL_PATH), { recursive: true });
    fs.writeFileSync(JOURNAL_PATH, JSON.stringify({ _comment: 'Written by scripts/signal-bot.js — every signal, '
      + 'taken or not. Your Taken/Skipped answers live in decisions.json. No money is stored here.', slots: N, entries: list }, null, 1) + '\n');
    console.log(`journal written (${list.length} entries, ${inUse()})`);
  } else if (jChanged) console.log(`(dry run) journal would change — ${inUse()}`);

  // remembered so the next run can tell a never-reported entry from an old one (isFresh). Only written
  // alongside a real change, so a run that saw nothing new does not commit just to bump a timestamp.
  if (changed) state._meta = { lastRun: Math.floor(Date.now() / 1000) };
  if (changed && !DRY) {
    fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
    fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2) + '\n');
    console.log(`\nstate written to ${STATE_PATH}`);
  }
  console.log(`\n${alerts} alert(s) this run.`);
})();
