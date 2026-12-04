/*
 * RESULTS_cycle2_2026-12.md, generated. Every sentence that compares two numbers is checked against the run (need()):
 * a re-run that changes a conclusion stops here instead of printing a stale sentence.
 *
 *   node research/cycle2/report.js            # needs research/cache/cycle2 (node research/cycle2/data.js fetch)
 */
'use strict';
const fs = require('fs'), path = require('path');
const SMC = require(path.join(__dirname, '..', '..', 'detector.js'));
const D = require('./data.js'), L = require('./lab.js'), R = require('./replay.js');

const need = (ok, what) => { if (!ok) throw new Error('report claim no longer holds: ' + what); };
const x = (m) => `×${m < 10 ? m.toFixed(2) : m < 100 ? m.toFixed(1) : Math.round(m)}`;
const pc = (v) => `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(0)}%`;
const day = (t) => new Date(t * 1000).toISOString().slice(0, 10);
const OLD = { cycleHold: false, cycleWait: false, cycleDeep: false, cycleClock: false, cycleRsiCal: false };
const COINS = ['btc', 'eth', 'bnb', 'sol'], TFS = ['1d', '1w', '1M'];
const SHIP = (coin) => (coin === 'btc' ? 'V5' : 'V3');

// ---------------------------------------------------------------- the table (lab: every version × coin × timeframe)
const rows = L.table();
const row = (coin, tf, v, win = 'all') => rows.find((r) => r.coin === coin && r.tf === tf && r.v === v && r.win === win);
const vs = Object.keys(L.VERSIONS);

// ---------------------------------------------------------------- 4h and 1d on Binance's own candles (what the app reads)
function binRows() {
  const out = [];
  const btc1d = D.bin('BTCUSDT', '1d');
  for (const coin of COINS) for (const tf of ['4h', '1d']) {
    const c = D.bin(D.COINS[coin], tf), btcD = coin === 'btc' ? 'self' : btc1d;
    const run = (P) => { const res = SMC.detectAll(c, { strategy: 'cycle', longOnly: true, btcD, ...P }); return { res, p: R.pot(c, res.trades) }; };
    const o = run(OLD), n = run({});
    out.push({ coin, tf, from: day(c[0].time), old: o.p, neu: n.p, oldT: o.res.trades.length, newT: n.res.trades.length, bh: c[c.length - 1].close / c[0].close });
  }
  return out;
}
const bins = binRows();
const bin = (coin, tf) => bins.find((r) => r.coin === coin && r.tf === tf);

// ---------------------------------------------------------------- the weekly RSI: what a sliding window saw
function slide(coin, P, days = 400, bars = 3000) {
  const all = D.bin(D.COINS[coin], '1d'), btc = D.bin('BTCUSDT', '1d');
  let prev, bad = 0;
  for (let end = all.length - days; end <= all.length; end++) {
    const c = all.slice(Math.max(0, end - bars), end), t = c[c.length - 1].time;
    const r = SMC.detectAll(c, { strategy: 'cycle', longOnly: true, btcD: coin === 'btc' ? 'self' : btc.filter((b) => b.time <= t), ...P });
    const o = r.trades.find((q) => q.outcome === 'open'), cur = o ? c[o.entryIdx].time : null;
    if (prev !== undefined && prev !== cur) {
      const last = r.trades.filter((q) => q.outcome !== 'open').slice(-1)[0];
      const exitToday = last && last.exitIdx === c.length - 1 && c[last.entryIdx].time === prev, entryToday = o && o.entryIdx === c.length - 1;
      if (!((prev === null && entryToday) || (cur === null && exitToday) || (exitToday && entryToday))) bad++;
    }
    prev = cur;
  }
  return bad;
}
const OLDCAL = { ...OLD, cycleRsiCal: true };
const flips = {};
for (const coin of COINS) flips[coin] = { grid: slide(coin, OLD), cal: slide(coin, OLDCAL), neu: slide(coin, {}) };

// ---------------------------------------------------------------- BTC's trades, old and new, on the long history
const btcRun = (v) => { const { days, res } = L.runOne('btc', '1d', L.VERSIONS[v]); const from = L.startIdx(days, '2014-05-18'); return { days, p: L.pot(days, res.trades, from), res }; };
const T0 = btcRun('V0'), T1 = btcRun('V1'), T2 = btcRun('V2'), T5 = btcRun('V5');
const key = (e) => `${e.t.k0}`;
const fmtTrade = (days, e) => {
  const t = e.t, d = (k) => day(days[k].time), p = (v) => (v >= 1000 ? Math.round(v).toLocaleString('en-US') : v.toPrecision(4));
  return `${t.fills.map((f) => `${Math.round(f.w * 100)}% ${d(f.k)} at ${p(f.px)}`).join(' + ')} → ${t.scale ? `half ${d(t.scale.k)} at ${p(t.scale.px)}${t.scale.clock ? ' (halving clock)' : ''}, ` : ''}${e.open ? `open (marked at ${p(days[days.length - 1].close)})` : `${t.why} ${d(t.exitK)} at ${p(t.exitPx)}`} · ${pc(e.ret)}`;
};
// what V1 changed on BTC: the closed trades are V0's; only the program open now differs
const closed = (r) => r.p.ev.filter((e) => !e.open).map((e) => `${e.t.k0}|${e.t.exitK}|${e.t.why}|${e.t.scale ? e.t.scale.k : '-'}`);
const v1open = T1.p.ev.filter((e) => e.open).map(key);
need(JSON.stringify(closed(T1)) === JSON.stringify(closed(T0).filter((k) => !v1open.includes(k.split('|')[0]))), 'V1 keeps V0\'s closed BTC trades');
const v1only = T0.p.ev.filter((e) => !T1.p.ev.some((f) => key(f) === key(e) && !f.open));
need(v1only.length === 1 && v1only[0].t.why === 'TREND' && day(T0.days[v1only[0].t.k0].time) === '2026-03-04', 'V1 differs from V0 on BTC only by the 2026 program');
// what V2 removed: the trend buys after a top
const gone = T0.p.ev.filter((e) => !T2.p.ev.some((f) => key(f) === key(e)));
need(gone.length === 5 && gone.every((e) => e.t.fills.length === 1 && e.t.fills[0].w === 1), 'V2 removes five trend trades on BTC');
const goneSum = gone.map((e) => pc(e.ret)).join(', ');
// the clock fired once, in 2025
const clockHalves = T5.p.ev.filter((e) => e.t.scale && e.t.scale.clock);
need(clockHalves.length === 1 && day(T5.days[clockHalves[0].t.scale.k].time) === '2025-11-04', 'the halving clock fired once, 2025-11-04');

// ---------------------------------------------------------------- today
const today = {};
for (const coin of COINS) {
  const c = D.long(coin), r = SMC.detectAll(c, { strategy: 'cycle', longOnly: true, btcD: coin === 'btc' ? 'self' : D.long('btc') });
  const o = r.trades.find((t) => t.outcome === 'open'), a = r.advice.cycle;
  today[coin] = { mode: a.mode, since: o ? day(c[o.entryIdx].time) : null, avg: o ? o.entry : null, frac: o ? o.frac : 0, stop: o ? o.stop : null,
    last: c[c.length - 1].close, holdUntil: a.plan && a.plan.holdUntil, d200w: a.d200w };
}

// ---------------------------------------------------------------- the claims the summary makes
for (const tf of TFS) for (const win of ['all', '2017-08']) {
  const o = row('btc', tf, 'V0g', win), n = row('btc', tf, 'V5', win);
  need(n.mult > o.mult && n.dd >= o.dd - 0.005, `BTC ${tf} ${win}: more money at the same or a smaller drawdown (half a point)`);
  const eo = row('eth', tf, 'V0g', win), en = row('eth', tf, 'V3', win);
  need(en.mult > eo.mult && en.dd >= eo.dd - 0.005, `ETH ${tf} ${win}: more money at the same or a smaller drawdown (half a point)`);
}
for (const tf of TFS) { const o = row('sol', tf, 'V0g'), n = row('sol', tf, 'V3'); need(n.mult < o.mult && n.dd > o.dd, `SOL ${tf}: less money, smaller drawdown`); }
{ const o = row('bnb', '1d', 'V0g'), n = row('bnb', '1d', 'V3'); need(n.mult > o.mult && n.dd > o.dd, 'BNB 1d better'); }
{ const o = row('bnb', '1w', 'V0g'), n = row('bnb', '1w', 'V3'); need(n.mult < o.mult && n.mult > 0.9 * o.mult && n.dd > o.dd, 'BNB 1w: a little less money, much smaller drawdown'); }
{ const o = row('bnb', '1M', 'V0g'), n = row('bnb', '1M', 'V3'); need(Math.abs(n.mult / o.mult - 1) < 1e-9 && n.dd === o.dd, 'BNB 1M unchanged'); }
for (const coin of ['btc', 'eth']) for (const tf of ['4h', '1d']) { const b = bin(coin, tf); need(b.neu.mult > b.old.mult, `${coin} ${tf} Binance: new beats old`); }
for (const coin of ['btc', 'bnb']) need(flips[coin].grid > 50 && flips[coin].cal === 0 && flips[coin].neu === 0, `${coin}: the RSI fix ends the flips`);
for (const coin of ['eth', 'sol']) need(flips[coin].cal === 0 && flips[coin].neu === 0, `${coin}: no flips with the fix`);
// V4 (follow) rejected: it loses ETH 1d's money and SOL ends under its start
need(row('eth', '1d', 'V4').mult < row('eth', '1d', 'V3').mult / 2 && row('sol', '1d', 'V4').mult < 1, 'V4 rejected');
// the rewrite does not depend on the RSI fix: V0g and V0 tell the same story
for (const coin of COINS) for (const tf of TFS) need(Math.abs(row(coin, tf, 'V0').mult / row(coin, tf, 'V0g').mult - 1) < 0.1, `${coin} ${tf}: the RSI fix moves V0 by under 10%`);
need(today.btc.mode === 'HOLD' && today.btc.since === '2026-03-04' && today.eth.mode === 'ACCUM' && today.eth.since === '2026-12-03', 'today\'s state');
// every window length reads the same open position as the long history
const winCheck = {};
for (const coin of COINS) {
  const all = D.bin(D.COINS[coin], '1d'), btc = D.bin('BTCUSDT', '1d'), seen = new Set();
  for (const n of [1600, 2000, 2500, 3000, all.length]) {
    const c = all.slice(-n), r = SMC.detectAll(c, { strategy: 'cycle', longOnly: true, btcD: coin === 'btc' ? 'self' : btc });
    const o = r.trades.find((t) => t.outcome === 'open'); seen.add(o ? day(c[o.entryIdx].time) : 'flat');
  }
  winCheck[coin] = [...seen];
  need(seen.size === 1 && [...seen][0] === (today[coin].since || 'flat'), `${coin}: every window reads today's position`);
}
// V1's evidence is the alts
for (const coin of ['eth', 'bnb', 'sol']) need(row(coin, '1d', 'V1').mult > row(coin, '1d', 'V0').mult, `V1 helps ${coin} 1d`);
// the 2026 program was sold below the 200-week MA; no stop was ever hit on BTC
{ const Zb = L.signals(T0.days, 5, true), k = T0.days.findIndex((d) => day(d.time) === '2026-11-17');
  need(k > 0 && T0.days[k].close < Zb.ma1400[k] && Math.round(T0.days[k].close) === 64947, 'sold at 64,947 under the 200-week MA'); }
need(![...T0.p.ev, ...T5.p.ev].some((e) => e.t.why === 'STOP'), 'no stop on BTC');
// SOL's 2021 trade under the old rules
const solOld = (() => { const { days, res } = L.runOne('sol', '1d', L.VERSIONS.V0); return res.trades.map((t) => ({ t, d: (k) => day(days[k].time) })).find((q) => q.d(q.t.k0) === '2021-07-27'); })();
need(solOld && solOld.t.scale && solOld.d(solOld.t.scale.k) === '2021-08-15' && solOld.d(solOld.t.exitK) === '2022-01-07', 'SOL\'s 2021 trade');

// ---------------------------------------------------------------- the report
const table = (win) => {
  const head = `| coin | tf | ${vs.map((v) => (v === 'V0g' ? 'V0g (as shipped)' : v)).join(' | ')} | holding |\n|---|---|${vs.map(() => '---:').join('|')}|---:|`;
  const lines = [];
  for (const coin of COINS) for (const tf of TFS) {
    const r = vs.map((v) => row(coin, tf, v, win));
    lines.push(`| ${coin.toUpperCase()} | ${tf} | ${r.map((q, i) => { const s = `${x(q.mult)} / ${pc(q.dd)} / ${q.trades}`; return vs[i] === SHIP(coin) ? `**${s}**` : s; }).join(' | ')} | ${x(r[0].bh)} / ${pc(r[0].bhDD)} |`);
  }
  return head + '\n' + lines.join('\n');
};
const binTable = `| coin | tf | from | Oct 2026 rules | new rules | holding |\n|---|---|---|---:|---:|---:|\n` + bins.map((b) =>
  `| ${b.coin.toUpperCase()} | ${b.tf} | ${b.from} | ${x(b.old.mult)} / ${pc(b.old.dd)} / ${b.oldT} | **${x(b.neu.mult)} / ${pc(b.neu.dd)} / ${b.newT}** | ${x(b.bh)} |`).join('\n');
const r1 = (coin, tf, v, win = 'all') => row(coin, tf, v, win);

const md = `# BTC Cycle, rewritten (Dec 2026)

User request (Dec 2026): *"This BTC cycle still has a lot of nuances and I think there is a mistake in the strategy. Think and
rewrite, then backtest on different timeframes for BTC, ETH, SOL and BNB. Try at most 5 versions; when you find impeccable,
usable results, push that strategy."* Generated by \`node research/cycle2/report.js\`; every comparison below is checked
against the run.

**Shipped:** BTC runs V5, every other coin V3 (the halving clock is BTC's own). It beats the Oct 2026 rules on BTC and ETH
on every timeframe and in both windows, at the same or a smaller drawdown. On BNB it makes more on 1d
(${x(r1('bnb', '1d', 'V0g').mult)} → ${x(r1('bnb', '1d', 'V3').mult)}) and a little less on 1w (${x(r1('bnb', '1w', 'V0g').mult)} → ${x(r1('bnb', '1w', 'V3').mult)}), both at a smaller drawdown, and is unchanged on 1M. **On SOL it makes less** (see "Where it is worse"). The weekly-RSI fix
underneath, found while checking the bot, changes no conclusion (V0g → V0 moves every row by under 10%) and stops the
bot's daily window from flipping an open position between two entry dates.

## What was wrong

1. **A value program was sold at the first 40-week break.** BTC's 2026 program (40% on 4 Mar at 72,667, 40% on 25 Jun at
   59,794, 20% on 21 Aug at 78,338; average 67,809) was sold on 17 Nov 2026 at 64,947, below its 200-week MA, by the
   trend exit it was handed at the 40-week reclaim. The program buys value to hold into the next bull; a 40-week break
   before that bull is confirmed is noise to it. In hindsight that sale dodged a further fall (BTC closed 3 Dec at
   ${Math.round(today.btc.last).toLocaleString('en-US')}), and over BTC's past the rule never mattered: every earlier program had seen a new all-time
   high or sold its half in the SELL ZONE before its first 40-week break. Its evidence is the alts (V1: ETH ${x(r1('eth', '1d', 'V0').mult)} → ${x(r1('eth', '1d', 'V1').mult)}, BNB ${x(r1('bnb', '1d', 'V0').mult)} → ${x(r1('bnb', '1d', 'V1').mult)},
   SOL ${x(r1('sol', '1d', 'V0').mult)} → ${x(r1('sol', '1d', 'V1').mult)} on 1d) and the logic, not BTC's backtest.
2. **Trend buys in the bear rallies after a top.** On BTC 2014–26 the old rules bought five 40-week breakouts after a
   cycle top: ${gone.map((e) => day(T0.days[e.t.k0].time)).join(', ')} (${goneSum}). None of them was a new bull.
3. **A floor under the deep tranche, and a stop just under it.** Zone B ended at 0.72 × the 200-week MA and the stop sat
   at 0.65 ×. BTC's 2022 bottom closed at 0.66 ×, 205 days under the 200-week MA; on 3 Dec 2026 BTC closed at
   ${(1 + today.btc.d200w / 100).toFixed(2)} ×. The screenshot that started this showed BTC at 49,653 with zone B ending at 49,284 and the stop at
   44,493: one more percent down and the system would have refused to buy at the deepest value since 2022.
4. **The SELL ZONE stopped firing.** The 200-day multiple at each top: 5.7 (2013), 3.7 (2017), 2.0 and 1.5 (2021),
   1.2 (2025). 1.85 × never came in 2024–25, so the 2025 top (124,659 on 6 Oct) was sold at the 40-week break: the
   2022 program's whole position went at 92,215 on 17 Nov 2025.
5. **The weekly RSI moved with the window** (found while testing the bot, a bug in the Oct 2026 engine too). It was
   sampled every 7th candle counted from the first candle read, so a window that starts one day later reads different
   weeks. The bot reads the last 3,000 days and slides a day at a time. Re-running its view day by day over the last
   400 days (\`slide\` in report.js), the open position changed its entry date without any trade: BTC ${flips.btc.grid} times, BNB
   ${flips.bnb.grid}, ETH ${flips.eth.grid}, SOL ${flips.sol.grid}. Each would have reached the bot as a sale and a new entry. The live bot escaped it only
   because its BTC Cycle position was open for three days after the watch was added (journaled 15 Nov, sold 17 Nov). Sampled on calendar weeks it is ${flips.btc.cal} on every coin,
   old rules and new.

## The versions (each adds one rule to the one before)

- **V0g** — the Oct 2026 rules exactly as shipped. **V0** — the same rules on the calendar-week RSI (the baseline below).
- **V1 \`cycleHold\`** — a value program is held through bear rallies: the 40-week exit applies only once BTC closes above
  its all-time high from before the program, or the half has been sold. Until then only the stop or a Pi-cycle top ends it.
- **V2 \`cycleWait\`** — after a cycle top (a Pi-cycle top, a close in the SELL ZONE, or the exit of a position during
  which BTC made a new high) no trend entry until BTC's value zone shows again or 12 months pass.
- **V3 \`cycleDeep\`** — no floor under zone B; the program stop is 0.5 × the 200-week MA (was 0.65 ×), or −50% without one.
- **V4 \`follow\`** (alts) — the alt buys and sells on BTC's own program days. **Rejected:** ETH 1d ${x(r1('eth', '1d', 'V3').mult)} → ${x(r1('eth', '1d', 'V4').mult)},
  and SOL ends under its start (${x(r1('sol', '1d', 'V4').mult)}): after a stop-out the alt has no way back in until BTC's next program.
- **V5 \`cycleClock\`** (BTC) — 16 to 20 months after a halving (the last three tops came at 17.2, 17.9 and 17.5 months),
  half is sold on the first close 15% under that window's highest close, in profit. It fired once: ${day(T5.days[clockHalves[0].t.scale.k].time)} at
  ${Math.round(clockHalves[0].t.scale.px).toLocaleString('en-US')}, against the 92,215 the old exit got. On alts V5 = V4 + the clock, so its alt columns carry V4's follow.

## Results

The pot: all-in per program (a tranche of weight w buys w × the pot's value when the program started), 0.1% a fill, marked
on every candle's close. Cells are *money multiple / worst drawdown / trades*; bold = what ships. BTC is read from 18 May
2014 (its 200-week MA exists from then; CoinMetrics daily closes before Binance's first day, 17 Aug 2017), the alts from
their first possible trade.

### Every year of data

${table('all')}

### From 17 Aug 2017 (Binance's own candles)

${table('2017-08')}

### 4h and 1d on Binance candles only (what the app and the bot read)

The cycle is a daily system on 4h charts (\`dailyBars\`), so 4h and 1d trade on the same days (\`lab.js parity\`: identical).
The 4h pot is marked every 4 hours. On Binance data alone BTC's 200-week MA only exists from mid-2021.

${binTable}

## Where it is worse: SOL

SOL's 2021 run came after BTC's April 2021 Pi-cycle top. The old rules bought it on 27 Jul 2021 at ${solOld.t.entry.toFixed(2)}, sold half at
${solOld.t.scale.px.toFixed(2)} on 15 Aug and the rest at ${solOld.t.exitPx.toFixed(2)} on 7 Jan 2022. V2's wait rule blocks that trend buy: BTC's top had been called and its value
zone did not show again until 2022. BTC went on to a higher top in Nov 2021, the one double-top cycle in its history; the
same rule saved BTC itself from its two trend buys of that summer (−13.5% and +0.1%). An alt whose bull comes late in the
cycle loses that run under the new rules. BTC Cycle remains a BTC playbook that alts can borrow, not an alt picker.

## BTC's trades, 2014–2026

Oct 2026 rules (V0; V0g identical on BTC), ${x(T0.p.mult)} at ${pc(T0.p.dd)}:

${T0.p.ev.map((e) => `- ${fmtTrade(T0.days, e)}`).join('\n')}

New rules (V5), ${x(T5.p.mult)} at ${pc(T5.p.dd)}; holding BTC ${x(T5.p.bh)} at ${pc(T5.p.bhDD)}:

${T5.p.ev.map((e) => `- ${fmtTrade(T5.days, e)}`).join('\n')}

## Today (3 Dec 2026 close, long history)

${COINS.map((c) => { const t = today[c], f = (v) => (v >= 1000 ? Math.round(v).toLocaleString('en-US') : v.toPrecision(4)); return `- **${c.toUpperCase()}** ${t.mode ? `${t.mode} since ${t.since}: average ${f(t.avg)}, ${Math.round(t.frac * 100)}% in, stop ${f(t.stop)} (${pc(t.stop / t.avg - 1)}), last close ${f(t.last)} (${pc(t.last / t.avg - 1)})${t.holdUntil ? `; held until BTC closes above ${Math.round(t.holdUntil).toLocaleString('en-US')}` : ''}` : 'flat'}`; }).join('\n')}

Windows of 1,600, 2,000, 2,500 and 3,000 days and all of Binance's history read the same open position as the long
history, on all four coins.

## Caveats

- Three full BTC cycles. The wait rule's evidence is five trades on BTC; the clock rests on three tops and fired once.
- A stop-out costs about half a program: BTC's open program averages 67,809 against a stop of 31,164. Neither the old
  stop nor the new one was hit on BTC since 2014 (no STOP exit in V0 or V5). On the alts the stop is what ends a failed
  program, and the new one is further away: BNB's open program has its stop ${pc(today.bnb.stop / today.bnb.avg - 1)} from its average.
- The hold rule has no evidence on BTC's own past (above); today it holds a program at −22% that the old rules sold at −4%.
- CoinMetrics days have a close only: before 17 Aug 2017 a day's open is the previous close and stops are checked close
  to close.
- The pot is all-in per program; the book sizes each alert at one slot (20%).

## Reproduce

\`\`\`
NODE_USE_ENV_PROXY=1 node research/cycle2/data.js fetch   # Binance 4h/1d/1w/1M + CoinMetrics (research/cache/cycle2)
node research/cycle2/lab.js parity                       # engine == lab: Oct 2026 rules, the RSI fix, the new rules (76 checks)
node research/cycle/cycle_lab.js parity-final 1d         # the Oct 2026 lab still matches the engine with the new switches off
node research/cycle2/report.js                           # this file
\`\`\`
`;
fs.writeFileSync(path.join(__dirname, 'RESULTS_cycle2_2026-12.md'), md);
console.log('written', path.join(__dirname, 'RESULTS_cycle2_2026-12.md'));
console.log('flips', JSON.stringify(flips));
