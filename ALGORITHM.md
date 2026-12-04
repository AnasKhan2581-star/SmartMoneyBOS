# SMC Trend Engine — Algorithm Spec (single source of truth)

Canonical definition of the detection + entry logic. The backtester (`detector.js`), the
TradingView Pine indicator, and the Node bot must all follow this. If a rule changes, change
it here first. Trades **both directions** on Binance **global spot** data.

## Universe & timeframe scaling (July 2026)

The app universe is 7 coins: **BTC ZEC SOL XRP XMR SUI LINK** (XMR delisted from Binance
Feb 2024 — historical backtest only). All quant lookback params are denominated in **days**
and converted to bars per timeframe (`SMA200` = 200 days on 4h, 1d and 1w alike); stop
multiples scale by `√(bars/day)` floored at 0.8 so stop distances stay constant in daily-vol
terms. Result: `composite` is profitable on 6/7 coins on 4h and 1d and 5/6 on 1w (only the
dead XMR listing is mixed) — same economic strategy on every TF. The Compare page runs all
4 strategies × 7 coins (daily, all-in, 0.1% fees/side) with 6M/1Y/CAGR/DD/WR/Sharpe.

**Monthly candles (Nov 2026, when Compare gained 1M).**
- Bars per day come from the spacing of the first two candles. A calendar month is 28 to 31 days, so any 27–32-day
  spacing counts as the average month, 30.44 days (`barDt`). A monthly series then reads the same lookbacks whichever
  month it starts in: the 200-day MA is 7 candles and the 200-week MA 46.
- A monthly candle closes on the 1st of the next month (`barEnd`). The Cycle reads BTC's daily state there, and
  `liqbrk` its BTC gate. Reading 30.44 days on from a February candle had looked 2–3 days into March.
- Every other timeframe is unchanged: verify.py, the Cycle parity checks (12/12 both), the gold parity checks and
  liqbrk's 660 runs all match.
- What monthly can't do:
  - Breakout never trades on it: its 149-candle MA is 12 years of months.
  - No coin has the 20 closed trades the ✓ needs: BTC makes 3 to 9 over its 112 months.
  - So monthly rows are context, never a pick. On BTC the Cycle makes 4 trades on monthly candles (×11.3) against 7 on
    daily ones (×25.2): the same big moves, read later.
- Compare's minimums are counted in time where 250 candles is more than two years:
  - A window needs 250 candles, or two years when that is fewer (`cmpMinBars`): 24 on 1M, and 105 on 1w, which used
    to need 4.8 years.
  - The window sweep's floor is 120 candles, or 3 years when that is fewer. Only 1M changes (36): 120 months is more
    history than any coin has.

## REJECTED: `zecdiv` — ZEC 15m MACD absorption divergence (built & removed July 2026)

Built, benched, shipped, then **removed by the user** ("that strategy is not working"). Recorded
here so it is not rebuilt. Setup: price lower high + MACD line higher high (absorption), buy the
0.6 retrace into an unmitigated candle + its FVG, fixed 1% SL / 5% TP.

Backtest was *positive* on paper — 46 trades, WR 32.6%, +0.759R, PF 1.88, +39.1%, maxDD 8.1%,
2024-08→2026-07 net of fees, positive in all 3 chronological folds. It still failed the user's
real bar. Why it was dropped, and the lessons that carry forward:

- **Too few trades to trust.** 46 trades in two years on 15m is ~2/month. At a 32.6% win rate
  that is a long, demoralising losing run between wins — statistically fine, practically unusable.
- **All the edge sat in one knob.** The MACD extension cap; every SMC gate was inert or negative
  (freshness disabling produced a *bit-identical* trade list; purity cost ~10 points of return).
  A strategy resting on one threshold is a fitted threshold, not a mechanism.
- **Fixed 1% stop ignores ZEC's volatility regime.** ZEC ranged $27→$700 over the sample; a
  constant % stop is far too tight in high-vol regimes and too loose in quiet ones. **Any future
  ZEC intraday strategy must scale stops by ATR, not by a fixed percentage.**
- **Fees dominate tight stops.** 0.1%/side on a 1% stop is ~0.2R per trade — 20% of risk, which
  pushed breakeven WR from 16.7% to ~20%.

Do not rebuild it. If revisiting divergence on ZEC, the only reusable finding is that a MACD
higher high *far above the zero line* marks an exhausted leg — useful as a **filter inside another
strategy**, not as a strategy on its own.

## `liqbrk` - buy-side liquidity continuation (July 2026)

> **SHIPPED Nov 2026 (user-approved; research/stopcap/, the RESEARCH entry "liqbrk after INIT's
> −41.7% stop-out" below) — two entry changes. Everything else in this section is unchanged.**
> 1. **No leader rescue:** `lbLeadPump` 0.5 → **0**. A breakout is bought only while BTC closes
>    above its 50-day MA. The parameter stays (a value above 0 brings the rescue back).
> 2. **A limit on the stop's distance (entries only):** no entry when the initial stop would be more
>    than 25% under the entry, i.e. when `lbStop` × ATR > `lbMaxStop` × close (`lbMaxStop` =
>    **0.25**, 0 = off). The stop itself is still 4 × ATR; a signal over the limit is skipped, not
>    bought with a tighter stop.
>
> **Why** (the 65 alert coins / the 103-coin list / the 103 plus 171 delisted coins; 4h, bought at
> the next open, 0.1% fee and 0.15% slippage):
> - The rescue's trades average −1.63% / −0.99% / −3.38% (63 / 66 / 215 trades) and lose on all
>   three sets from 2022 (−3.10% / −0.74% / −4.43%). A two-day pump makes a coin a "leader", so in a
>   weak market the rule bought the top of pumps: INIT 4h, 10 Nov 2026, +120% in three days, stop
>   42% under the entry, stopped out at −41.7%.
> - Trades whose stop is over 30% away lose on all three sets (−2.77% / −4.13% / −5.27%). From 25%
>   to 30% the sets disagree (−6.18% / +3.86% / +0.59%), so 25% is a choice about the worst loss,
>   not about profit.
> - Both together: average trade +1.72% → +2.16% / +2.22% → +2.29% / +0.62% → +0.95%; trades losing
>   over 20%: 50 → 17 / 15 → 7 / 167 → 58; worst trade −42% → −25% / −32% → −25% / −46% → −25%; 8% /
>   5% / 11% fewer trades.
> - Clamping the stop on the same trades does not help (more of them end below −20%), and a smaller
>   buy earns less per trade than skipping.
> - Limits: both rules were written after looking at losing trades; the rule still loses about 6
>   trades in 10 and the 5-slot pot still draws down more than 50%. In a weak market there are now
>   no Breakout buys at all, which gives up the few early-cycle leaders the rescue caught (2 trades
>   in 2023 on the alert coins).
>
> **In the code.** `advice.signals` gains "Stop within 25% of the entry (now N%)"; `advice.lb` gains
> `stopDist` and `maxStop`; `advice.next.blocked` can carry `{ why: 'stop', dist, max }`, and under
> a weak BTC it carries `{ why: 'btc' }` with `lead: null`. `research/liqbrk_lab.js` follows the
> engine (parity); studies from Oct–Nov 2026 pin the rules they measured with
> `L.useRules('2026-10')`. The bot's `RULES.liqbrk` is `liqbrk-2026-11-btc50-maxstop25-scale3R`; a
> position opened under the Oct 2026 rules is still managed to its exit by them (`LEGACY` in
> signal-bot.js).

> **SHIPPED Oct 2026 (user-approved) — two additions on top of the rules below. Defaults; each switches off.**
> 1. **Market gate (entries only):** take a signal only if **BTC closes above its own 50-day MA**
>    (`lbBtcMaDays` = 50, 0 = off) **OR the coin itself is up ≥ 50% over the last 30 days**
>    (`lbLeadPump` = 0.5, 0 = no rescue — a leader running on its own is allowed through; **the
>    rescue was switched off in Nov 2026, see the block above**). BTC is read
>    from the last BTC candle that has CLOSED by the coin candle's close — never later. If the caller
>    supplies no BTC series the gate is open and the result says so (`btcGate: 'missing'`).
> 2. **Scale-out:** sell **half at entry + 3R** (`lbScaleR` = 3, 0 = off; R = entry − initial stop),
>    filled at that level; the other half stays on the unchanged rules (4×ATR stop, prior-1-day-low trail).
>    The trade record keeps one row: `exitPrice` is the weighted average of both halves and `scale`
>    = `{idx, px, w}` says when and where the first half went, so every equity path can mark the
>    remaining half correctly.
> The 149-bar MA, the 1×ATR decisive break and every other rule below are unchanged.
>
> **Why this and not the alternatives** (research/RESULTS_liqbrk_2026-10.md §25; honest fills, 32 coins,
> both walk-forward cycles, your 15 coins, and a coin list frozen in 2021 incl. LUNA/FTT, traded 2023→
> as the hindsight-free test):
> - The trades a BTC filter removes are **break-even as a group** (2h PF 0.99; 4h 1.21 but 0.87 without
>   its top 2%) — the filter mostly removes junk, so keeping it beats not having it.
> - Its real cost is the early-cycle leader (FET Jan 2023, ZEC Sep 2025): the "coin +50% in 30 days"
>   rescue and the faster 50-day BTC MA (vs 100) win some of those back. Most of the biggest skipped
>   winners are not catchable by any rule tested — that cost is accepted.
> - Against current rules / BTC>100d + ½ at 3R / this, on the frozen-2021 list 2023→ (one pot, 10 slots):
>   **4h 2.8× DD −32% / 2.7× −31% / 3.0× −28%**; **2h 1.3× −59% / 1.1× −50% / 1.7× −42%**; your 15 coins'
>   median drawdown 4h −58% / −54% / **−43%**, median net +92% / +77% / **+171%**.
> - The ATR-trail exits (k=4) score higher on profit factor without the top trades, but made LESS money
>   on the frozen list (4h 1.5–2.6×) at deeper drawdown (−37…−47%) — they hold ~7 days and block slots.
>   Rejected for shipping.
> - Honest limits: on the frozen list every variant trails **BTC buy & hold (4.9×, DD −54%) in 2023→**;
>   2h barely beats cash there. **4h is the timeframe this is validated for.**


A **swing** system that runs on 15m bars: it holds ~30h and trades ~6x/month. It is **not** a
day-trading setup - three day-trade variants were built and all lost to it (see below). Built for
**ZEC 15m**, day-denominated so it runs on any TF. Long only.

**The finding that drove it.** Three original liquidity strategies were built and all three lost
money in *every* fold (see the rejection list below). A forward-return study explained why: on ZEC
15m the classic SMC premise is inverted. Measuring the +96-bar forward return from the next open,
against an unconditional baseline of **+0.647%**:

| feature | weakest bucket | strongest bucket |
|---|---|---|
| position in the 96-bar range | bottom 20% ("discount") **-0.022%** | top 20% (breakout) **+1.645%**, 54% up |
| distance from rolling VWAP | below VWAP +0.19% | > +3 ATR above **+1.501%**, 55% up |
| RSI(14) | 25-40 -> +0.31% | **>75 -> +1.867%**, 57% up |
| 96-bar momentum | -3...+3% -> +0.129% | **>+8% -> +1.932%** |
| ATR% of price | mid -> +0.30% | **>1.2% -> +2.218%** |
| hour of day (UTC) | 0.629% | 0.667% - **no session edge at all** |

Monotone in the same direction on every feature. **Buying "discount" on ZEC 15m returns less than a
random entry.** Strength continues; weakness does not revert. A breakout *is* a liquidity event -
short stops and resting breakout orders sit above the prior high - so the correct trade is to join
the raid, not fade it.

**Rules** (lookbacks day-denominated unless marked bar-native; `S(d)` = d days in bars):
1. **Entry** - the FIRST close above the prior `lbBreak` **2-day** high (the BSL pool),
   **and** close > the `lbTrend` **5-day** SMA, **and** close > the `lbMaBars` **149-bar** SMA
   *of the timeframe being traded* (see below), **and** volume >= `lbRelVol` **1.3x** its 1-day average.
   Since Sep–Nov 2026 also: the close clears that high by `lbBrkExt` **1 x ATR**, BTC is above its
   50-day MA, and the stop would be at most `lbMaxStop` **25%** under the entry (the blocks above).
2. **Stop** - `lbStop` **3 x ATR** of the trading timeframe (4 x since Sep 2026). Deliberately bar-native, not a fixed %:
   ZEC ran $21->$750 in the sample and a constant-% stop is the documented reason `zecdiv` failed.
3. **Exit** - trail out on a close below the prior `lbExit` **1-day** low, or the stop. The 149 MA
   gates **entries only** - an open position is never closed because price slips back under it.

**The 149 MA filter is bar-native on purpose, and it is the one exception to the day-denominated
rule.** Every other lookback here is stated in days and converted with `S(d)` so a strategy means
the same thing on 15m, 4h and 1d. `lbMaBars` is deliberately *not*: it is 149 bars of whatever
chart is selected, because that is what the trader reads off the screen. Consequence, and it is a
real one: the filter is **not the same economic signal across timeframes** - 149 bars is ~37 hours
on 15m, ~25 days on 4h, ~149 days on 1d. On 15m it is a fast filter that sits *inside* the 5-day
(480-bar) `lbTrend` SMA and mostly removes entries that break out while short-term price is still
below its own mean; on 1d it is close to a 200-day-MA regime gate and will cut trade count hard.
Set `lbMaBars: 0` to switch it off.

**Not yet benchmarked.** Added Sep 2026 at the user's request. Every liqbrk number in this file
(and the CORRECTION below) was measured **without** this filter; none of them have been re-run with
it. Before quoting a result for the filtered system, re-run the full-history ZEC 15m benchmark
(258k bars) per the CORRECTION's process lesson - not the cached 2-year window.

**Benchmark, ZEC 15m, 69,120 bars (2024-08 -> 2026-07), net of 0.1%/side:**

| model | trades | WR | PF | return | maxDD | time in market |
|---|---|---|---|---|---|---|
| risk-based (1% equity/trade) | 134 | 33.6% | 2.91 | **+304%** | **13.5%** | 24% |
| exposure, Invest 100% | 134 | 33.6% | 2.91 | +683% | 38.3% | 24% |
| buy & hold | - | - | - | +1086% | **74.0%** | 100% |

Positive in **all three chronological folds**; 6/9 quarters positive with the losing quarters
trivial (-1.0%, -2.2%, -0.6%) against wins of +86.8%, +39.5%, +39.8%.

**It is a plateau, not a fitted cell** - this is the key robustness evidence. Holding everything
else fixed: breakout length 96/144/192 bars all return 245-262%; stop 2.5-4 ATR all work (wider
stop => higher WR, lower DD, monotone); exit length 96/192 both ~250-284%; and the relVol and trend
filters change the result by only a few points. The **mechanism** carries the edge, not a threshold -
the opposite of `zecdiv`, where one knob carried everything.

**Cross-market check** (1% risk): positive on 4/6 coins at 1d (BTC 40% WR / PF 1.46 - ZEC 38%/2.59 -
SOL 44%/2.83 - XRP 28%/2.85 - SUI 35%/1.77 - LINK 41%/1.25) and 4/6 at 4h. Strongest where it was
designed, merely decent elsewhere - the signature of a real effect rather than a curve fit.

**REJECTED on the way here - do not rebuild** (all three lost in every fold, and the excursion study
showed their signal bars were statistically indistinguishable from random bars):
- **S1 stop-run reclaim** - SSL pool raided then reclaimed, bullish candle, volume >=1.5x, buy only
  in discount. n=643, WR 33.0%, PF 0.75, **9/9 losing quarters**. The discount filter was actively
  harmful.
- **S2 session liquidity** - Asian-range (00:00-08:00 UTC) low swept and reclaimed during the
  London/NY window. n=201, WR 45.8% but PF 0.66. Decent hit rate, negative expectancy, and the
  hour-of-day scan later showed **no session edge at all** on this pair.
- **S3 liquidation-cascade fade** - price >=2 ATR below rolling VWAP on a volume spike, reversal bar,
  target VWAP. n=435, WR 36.1%, PF 0.65, 9/9 losing quarters. Fading extension is backwards here.



### Oct 2026 — Portfolio selection: the three coins the home screen trades

The Portfolio home runs `liqbrk` on **ETH, SOL and LINK**, equal-weighted, with the rest of the
watchlist on the bench as a ranked radar. Picked from the **nine-year 4h panel** and the Sep 2026
symbol study above, not from intuition.

| coin | yrs | trades | window stability | maxDD (9.1y) | WR | why |
|---|---|---|---|---|---|---|
| **ETH** | 9.1 | **92** | **100%** | **−25%** | 47% | the standout on every axis at once; two full cycles |
| **SOL** | 6.1 | 58 | 93% | −39% | 52% | best growth of the rest (CAGR 24.7%) — but see the warning |
| **LINK** | 7.7 | 66 | 93% | −34% | **61%** | highest win rate in the panel; steadies the sleeve |

**Two warnings that must not get lost.**

1. **SOL's record here is 4h-ONLY.** On 1h and 2h its bull-regime profit factor falls to
   **0.81 / 0.92** once its best three trades are removed — it is one of the symbols whose
   headline number is a lottery ticket. It earns its slot on 4h and nowhere else.
2. **BTC is not on the user's watchlist and is the best vehicle this strategy has.** It is the
   only symbol that stays above 1.0 on both 1h and 2h after dropping its three best trades
   (2.44→1.50, 2.41→1.73) and the only one to beat a same-span random-entry control. On 4h it is
   89 trades / 100% stability / WR 52%. It sits on the radar; promoting it is a one-line change
   to `PF_CORE`.

**Excluded, with reasons:** XRP (WR 31%, and 2.97→0.89 after dropping its best three — a lottery
ticket); BNB (100% stability and 83 trades, so a defensible swap for LINK if you want stability
over growth, but CAGR 13.2% is the weakest of the candidates); SUI, INJ, ARB, HBAR (**not in the
research cache at all** — and INJ/ARB/HBAR are precisely the high-beta, short-history profile
where the AVAX/XRP fat-tail illusion appears, so do not assume they work).

**Regime is weighted above symbol choice**, per the Sep 2026 study: entries taken while BTC is
above its own 200-day MA ran PF 1.71 vs 1.00 below it on 1h (2.15 vs 1.44 on 2h), bull beat bear
in 4/4 out-of-sample cells, and the bull edge did not decay. The home screen therefore shows the
**BTC** regime, not each coin's own.

**Timeframe: 4h.** Not a preference — 4h is the peak of the measured timeframe ranking (most
trades, best window stability, shallowest drawdowns), and 10k bars spans ~4.6y where 1h spans
~1.1y, i.e. a single regime.

### Market regime read (display only, Oct 2026)

`advice.regime` classifies the backdrop as BULL / NEUTRAL / BEAR from the **200-day MA's own
slope** over the last 30 days plus price-vs-MA, and reports how long the state has held. The
Portfolio screen reads it from **BTC** (`PF_REGIME_SYM`) because that is the gate the Sep 2026
study validated; it **changes no trading rule** — no entry, exit, stop or size depends on it.

It deliberately uses MA *slope* rather than a price/MA crossing. A crossing test oscillates in a
grinding bear, which is why sweeping `lbTrend` from 5 to 200 days never rescued fold B; that
sweep is evidence against naive MA gates, not against regime classification. The **BTC market
veto** (gate entries on the regime rather than only displaying it) is designed and measured but
still **NOT SHIPPED** — see "Still NOT shipped" above.

### CORRECTION: the 13.5% drawdown was a test-window artifact (Aug 2026)

The benchmark above was run on **2024-08 -> 2026-07** because that was the cached window. The
Python desktop tester (`pytester/`, no 10k-bar cap) re-ran `liqbrk` on the **full listed ZEC 15m
history: 258,228 bars, 2019-03-21 -> 2026-08-03**. The result is materially worse and the earlier
"positive in all three folds" claim does NOT survive:

| window | n | WR | PF | net | maxDD | losing quarters |
|---|---|---|---|---|---|---|
| 2024-08 -> 2026-07 (as first reported) | 134 | 33.6% | 2.91 | +304% | **13.5%** | 3/9 |
| **2019-03 -> 2026-08 (full history)** | **553** | **23.9%** | **1.39** | **+199%** | **61.1%** | **15/31** |

Fold breakdown on full history: A +28.1% / **B -33.0% (55.4% drawdown)** / C +248.8%. Fold B spans
roughly 2021-09 -> 2024-01 - ZEC's grind from ~$200 to ~$20. The strategy bleeds for about two and
a half years: 22Q2 -13%, 23Q1 -10%, 23Q3 -21%, 23Q4 -13%, 24Q2 -14%.

**A stronger regime filter does not fix it.** Sweeping `lbTrend` from 5 to 200 days leaves fold B
negative at every setting (expR -0.21 to -0.41); the best it buys is drawdown 61% -> 52%. This is
structural: a long-only breakout system in a multi-year bear market has nothing to do but lose
slowly.

**What is still true:** over 7.4 years it is net positive (+199%) and its 61% drawdown beats buy &
hold's 96%. **What is not true:** that it is a low-drawdown system. Size it as a bull-regime
strategy that will go quiet-to-negative for years at a time, not as an all-weather one.

**Process lesson:** validate on ALL available history, not the window that happens to be cached.
Two years of a bull market flattered every statistic here.

### `liqbrk` is a SWING system, not day trading (recorded July 2026)

It runs on 15m bars but **holds ~1-2 days (avg 30.7h) and trades ~6x/month**. Labelling it
"intraday" was wrong and is corrected in the UI.

**Three genuine day-trading variants were built and ALL lost to it** (identical engine, next-open
fills, 0.1%/side, 1% risk; every candidate forced to avg hold <=12h and >=15 trades/month, and
required positive in all three chronological folds):

| system | n | WR | PF | net | maxDD | /mo | hold |
|---|---|---|---|---|---|---|---|
| **SWING liqbrk (kept)** | 136 | 34.6% | **2.66** | **+250.9%** | **13.3%** | 5.7 | 30.7h |
| DT1 intraday breakout (2h break / 6h trail / 12h cap) | 533 | 36.0% | 1.28 | +126.8% | 18.6% | 22.5 | 7.1h |
| DT2 momentum pullback (dip to fast EMA in uptrend) | 365 | 37.0% | 1.13 | +31.5% | 20.3% | 15.4 | 6.0h |
| DT3 squeeze expansion (range compression -> first break) | 360 | **43.3%** | 1.14 | +25.6% | 17.6% | 15.2 | 4.6h |

DT3 has the best win rate but PF 1.14 and a **negative first fold** - a coin flip after costs.

**Why day trading loses here, quantitatively:**

| | avg gross move/trade | 0.2% round-trip fee as % of that move | total fee drag | biggest winner | top-5 winners = % of gross profit |
|---|---|---|---|---|---|
| SWING | **2.179%** | **9%** | 28% of notional | **+147.9%** | **44%** |
| DT1 | 0.596% | **34%** | **103% of notional** | +49.4% | 15% |

Two independent killers. (1) **Fees**: a day trade's average move is 0.6%, so the round trip takes
34% of it, and across 517 trades the drag exceeds the entire notional. (2) **The fat tail is the
edge**: 44% of the swing system's gross profit comes from its top 5 trades, and its best ran +148%.
A 12h hold cap makes that structurally impossible - you cannot hold a +148% move for 12 hours.

**Do not retry day trading on this pair** unless fees drop by an order of magnitude (maker rebates)
or a genuinely different, higher-frequency edge is found and PROVEN against a random baseline first.

**Engine bug this exposed** (fixed July 2026): `runQuant` guarded *every* strategy with
`if (n < maLen + 2) return` and started its loop at `maLen`, where `maLen` is the **200-day** MA -
19,200 bars on 15m. Any intraday strategy therefore returned **zero trades** on windows shorter
than 200 days, silently. Warm-up is now per strategy.

## Session overlay + `lbBrkExt` + rejected intraday strategies (Sept 2026)

### Session overlay (SHIPPED, visual only)
`index.html` → `SESSIONS` / `sessionBlocks()` / `drawSessions()`. LuxAlgo-style boxes over
each contiguous run of bars inside a session, drawn **first** in `drawOverlay` so they sit
under cycle zones, liq heat and trade zones. Auto-hidden when bar interval ≥ 1d. Toggle:
`#showSessions`. Trade markers on intraday charts read `buy US 18:30` — session + IST clock.

| Block | UTC | IST | Role |
|---|---|---|---|
| Asia | 00–07 | 05:30–12:30 | builds the overnight range |
| Pre-US | 07–13 | 12:30–18:30 | lowest volume/volatility |
| US | 13–21 | 18:30–02:30 | expansion window |

Binance spot 1h 2019–2026: US block averages 97bp range/hour vs 78bp pre-US (1.24×); most
volatile hour is 14:00 UTC / 19:30 IST at 112bp. Note this does **not** contradict the
"no session edge" finding on ZEC — that measured *directional* edge by hour; this is range.

### `lbBrkExt` — decisive-break gate (SHIPPED, **DEFAULT 1.0 — ON**, with `lbStop` 3→4)
New liqbrk param. The close must clear the `lbBreak` high by **≥ n × ATR**, not merely clear it.
**Defaults changed Sep 2026: `lbBrkExt` 0 → 1.0 and `lbStop` 3.0 → 4.0.** Setting `lbBrkExt: 0`
and `lbStop: 3.0` restores the pre-Sep-2026 system exactly (verified byte-identical on SOL 1h,
41,552 bars, 247 trades). `detector.js` and `pytester/strategies.py` were changed together and
cross-checked: identical entry-index lists on SOL 1h (109), BTC 1h (121), LINK 4h (66).

Researched on **Binance spot 1h, 2022-01-01 → 2026-09-28, 10 symbols** (BTC ETH SOL AVAX
LINK XRP ADA DOT BNB DOGE), 0.1%/side, next-bar-open entry, stop-first on intrabar
ambiguity. Port validated against this file's 1d cross-market check (BTC 43.4% WR measured
vs 40% published, SOL 40.4% vs 44%, XRP 28.7% vs 28%).

| | baseline | +brkExt 1.0 | +brkExt +stop 4ATR |
|---|---|---|---|
| trades | 2512 | 655 | 1257 |
| win rate | 30.2% | 33.1% | **35.6%** |
| expectancy | +0.143R | +0.202R | **+0.250R** |
| profit factor | 1.10 | 1.14 | **1.33** |
| max drawdown | −77.8% | — | **−51.8%** |
| 2022 (bear) | −0.211 | — | −0.074 |

Plateau, not a fitted cell — monotone in WR and expR from 0.0 → 1.0 ATR, and IS/OOS agree
at the top (1.0 ATR: IS +0.197 / OOS +0.212). Win rate improved on **10/10 symbols**.

### Still NOT shipped: BTC market veto + concurrency cap
> **Update Oct 2026:** both are now live in other forms. The BTC gate shipped as "BTC above its 50-day MA or a 30-day
> leader" (top of this section), and the **book cap shipped in the signal bot as 5 slots** — see "The trading book"
> below. `detector.js` itself stays single-symbol; the cap lives where the book does.

Two further changes measured but **NOT shipped to `detector.js`**, because the app is
single-symbol and has no book-level state:

- **Skip the signal when BTC 30-day momentum < −10%** (BTC read at the signal bar close).
  Pooled: WR 35.6→36.1%, expR +0.250→+0.316, PF 1.33→1.49, and **2022 turns positive
  (−0.074 → +0.085)**. Plateau: monotone from −30% to −5%.
- **Cap open positions at 5 across the book.** Max drawdown −51.8% → −39.6%. Monotone:
  cap3 −33.9%, cap2 −26.1%, cap1 −13.7%.

Together (veto + cap5): n=851, WR 35.8%, expR +0.289, PF 1.50, CAGR +60.6%, maxDD −39.6%,
Sharpe 1.02, **5/5 positive years**, 2022 **+0.195**. 9/10 symbols clear WR ≥30% with
positive expectancy.

**Why the BTC veto works where an own-asset trend gate does not.** Gating on the traded
asset's own rising 50-day MA made 2022 *worse* (−0.211 → −0.479): in a bear, "my MA is
rising" selects for failed counter-trend rallies. BTC momentum is market beta, and the rule
is asymmetric — it vetoes the worst regime instead of requiring the best. Requiring BTC
*strength* (mom ≥ +5%) decays out-of-sample (+0.100); vetoing BTC *weakness* does not.

**Not ZEC-validated.** ZEC is unreachable from the research sandbox (Binance blocked; the
only public ZEC mirror covers 2019-03→2019-12 only, n=12–31 — directionally consistent,
far too small to count). Run `python pytester/liqbrk_v2_test.py` on ZEC 15m full history
(258k bars) before quoting any of these numbers for ZEC, per the CORRECTION's process lesson.

### Sep 2026 — symbol selection: the app's bar-count window cannot pick one
Asked "which symbol does `liqbrk` work on, tested at 650 / 1350 / 4350 bars on 1h and 2h."
Run through `detector.js` itself with the app's own params (`liq=show`, atrLen 14,
lbBrkExt 1.0, exposure equity, 0.1%/side) so the numbers are the app's numbers — pipeline
verified against this file's recorded cross-check: **SOL 1h 109 and BTC 1h 121 entries,
exact match**; pooled 10-symbol 1h WR 36.5% / PF 1.37 vs the research harness's 35.6% / 1.33
(gap = same-bar-close vs next-bar-open entry).

**A single bar-count cell carries almost no information.** Sliding the *same* window back
through history in 1-month steps, per symbol on 1h:

| bars | avg trades/window | WR range across windows | windows disagreeing on sign |
|---|---|---|---|
| 650 | **0.9 – 1.5** | 0% – 100% | 12–26 of 57 |
| 1350 | 2.2 – 3.5 | 0% – 100% | 17–28 of 56 |
| 4350 | 7.7 – 12.4 | 8% – 83% | 13–25 of 51 |

650 bars on 1h is ~27 days; at ~1 trade it is a coin flip, and DOGE 1h/650 returns **zero
trades**. Even at 4350 bars roughly half the windows disagree with the other half on whether
a symbol is profitable (ETH 1h/4350 spans −33.7% to +58.3% on window placement alone). This
is the same window-size trap as the CORRECTION above. **Do not select a symbol, or judge the
strategy, from one bar-count cell.**

**The 2h "edge" was an era, not a timeframe.** Against a matched random-entry control (same
trade count, same hold-length distribution, 3000 draws), full history: 1h beat the control on
2/10 symbols, 2h on **8/10**. But the 2h cache starts 2017–2020 while 1h starts 2022.
Restricting 2h to 2022+ — the identical span — collapses it to **1/10** (BTC, p=0.003).
There is no 2h edge; there was a 2017–2021 bull market.

**Regime is the variable that matters, and it holds out of sample.** Labelling each entry by
whether BTC closed above its own 200-day MA on the prior daily close, pooled over 10 symbols:

| | 1h bull | 1h bear | 2h bull | 2h bear |
|---|---|---|---|---|
| n | 539 | 475 | 687 | 475 |
| win rate | 40.1% | 32.4% | 42.8% | 40.0% |
| profit factor | **1.71** | **1.00** | **2.15** | **1.44** |
| avg net / trade | +1.4% | −0.0% | +2.9% | +1.0% |

Split at 2024-07-01, nothing fitted to either half: 1h bull PF 1.16 (IS) → **2.49** (OS);
1h bear 0.94 → 1.08. 2h bull 2.18 → 2.05; 2h bear 1.56 → 1.13. Bull beats bear in **4/4**
half-by-timeframe cells and the bull edge does not decay. In bear regime on 1h the system is
exactly breakeven (PF 1.00) — consistent with the 2.5-year ZEC bear bleed.

**Most symbols' headline PF is two or three trades.** Bull-regime PF with the best 1 and
best 3 trades removed:

| symbol | 1h PF → drop best 3 | 2h PF → drop best 3 | biggest trade |
|---|---|---|---|
| **BTC** | 2.44 → **1.50** | 2.41 → **1.73** | +30% |
| ETH | 1.69 → 0.97 | 2.64 → **1.62** | +58% |
| LINK | 1.54 → 0.85 | 1.91 → 1.27 | +48% |
| DOGE | 1.56 → 0.81 | 2.61 → 1.17 | +156% |
| AVAX | 2.02 → 1.03 | 4.50 → 1.32 | +200% |
| XRP | 2.97 → 0.89 | 1.59 → 0.60 | +161% |
| SOL | 1.29 → 0.81 | 1.48 → 0.92 | +54% |

AVAX's 4.50 and XRP's 2.97 are single lottery tickets, not systems. **BTC is the only symbol
that stays above 1.0 on both timeframes after dropping its three best trades, and the only
one to beat the random-entry control on same-span (2022+) data.** It also carries the lowest
full-history drawdown (1h −23.2%, vs ETH −39.8%, SOL −41.9%, XRP −58.8%). BTC 1h full
history is the best cell in the whole grid: 121 trades, WR 38.0%, PF 1.68, **+183.6% vs
buy & hold +77.8%, maxDD −23.2%**, 18.8% time in market.

Practical read: **run it on BTC (2h preferred, 1h acceptable), only while BTC is above its
200-day MA, and treat symbol choice as far less important than the regime gate.** ETH on 2h
is a defensible second. SOL does not clear the bar on either timeframe. INJ / ARB / HBAR
were requested but are **not in the research cache and untestable from the sandbox** — and
they are exactly the high-beta short-history profile where the AVAX/XRP fat-tail illusion
shows up, so do not assume they work.

### Sep 2026 — the Compare tab now sweeps windows, and 4h is where `liqbrk` lives
Compare gained a **Window sweep** column, a **Trades** column, **1h and 2h** timeframes, a
**user-set bar count** (`#cmpBars`, with a live span readout) and an **editable symbol list**
(both persisted to `localStorage`). The sweep slides a window of 35% of the loaded history,
stepped by an eighth of itself, across the equity path `pathStats` already builds — so it
costs no extra engine runs and no extra fetches — and reports the share of window placements
that were profitable plus the spread. The ✓ verdict now also requires ≥30 closed trades and
≥70% of windows profitable.

Running it across the symbol list exposed a monotone timeframe ranking, `liqbrk` at each TF's
default bar count (4 symbols BTC/ETH/SOL/LINK, trade counts and window-stability per symbol):

| TF | span | trades | window stability | ✓ rows |
|---|---|---|---|---|
| 1h | ~14 mo | 22–30 | 20–33% | 0 |
| **2h** | ~2.3 y | 27–47 | 33–87% | 1 |
| **4h** | ~4.6 y | 33–45 | **100% on all four** | **4** |
| 1d | ~12.3 y | 9–19 | 13–81% | 0 |
| 1w | ~11.5 y | 0–2 | 0–6% | 0 |

Quality climbs 1h → 2h → 4h and then falls off a cliff at 1d/1w, where the strategy simply
does not fire often enough to measure (1w: 0–2 trades across four symbols). **4h is the peak
on every axis at once** — most trades, best stability, shallowest drawdowns. The full 10-symbol
4h detail:

`liqbrk` on 4h across 10 symbols, 31–45 trades each, sweep stability in brackets:

| symbol | CAGR | maxDD | WR | windows profitable |
|---|---|---|---|---|
| DOGE | +35.9% | −39% | 32% | **100%** (+17% … +147%) |
| ETH | +33.7% | −24% | 47% | **100%** (+10% … +157%) |
| BTC | +31.3% | **−14%** | 52% | **100%** (+19% … +145%) |
| XRP | +27.5% | −36% | 31% | 87% (−4% … +218%) |
| SOL | +24.7% | −32% | 52% | **100%** (+35% … +118%) |
| LINK | +15.2% | −26% | 61% | **100%** (+9% … +42%) |
| BNB | +13.2% | −19% | 57% | **100%** (+6% … +33%) |

### Oct 2026 — CORRECTION: 4h was never capped at 4.6 years, and the shallow drawdowns were fake
The 10,000-bar ceiling was a self-imposed `max=` on the Bars input, **not a Binance limit**.
`fetchKlines` pages backwards through `endTime`, so depth is bounded only by the pair's listing
date: **BTCUSDT 4h reaches 2017-08-17 — 19,959 bars, 9.1 years, two halving cycles.** The old
code comment ("4h maxed: ~4.6y is all Binance serves") was wrong and the Sep 2026 note above
repeated it. The cap is now 60,000 and the 4h/2h defaults are 20,000.

Re-running 4h over 9.1 years instead of 4.6 splits the earlier caveat cleanly in two — one half
was right, the other was not:

| symbol | yrs | trades 4.6y→9.1y | stability 4.6y→9.1y | **maxDD 4.6y→9.1y** |
|---|---|---|---|---|
| ETH | 9.1 | 45 → **92** | 100% → **100%** | −24% → −25% |
| BTC | 9.1 | 42 → **89** | 100% → **100%** | **−14% → −39%** |
| BNB | 8.9 | 37 → **83** | 100% → **100%** | **−19% → −38%** |
| XRP | 8.4 | 42 → 73 | 87% → **100%** | −36% → −36% |
| ADA | 8.4 | 31 → 70 | 53% → **80%** | −44% → −44% |
| LINK | 7.7 | 33 → 66 | 100% → 93% | −26% → −34% |
| DOGE | 7.2 | 34 → 60 | 100% → 87% | **−39% → −74%** |
| SOL | 6.1 | 44 → 58 | 100% → 93% | −32% → −39% |
| DOT | 6.1 | 33 → 45 | 60% → **80%** | −30% → −30% |
| AVAX | 6.0 | 31 → 44 | 87% → 93% | −35% → −35% |

**Wrong half of the caveat:** the bull-only window did *not* overstate consistency. Across two
cycles — including the 2018 and 2022 bears — window stability **held or improved on 7 of 10
symbols**, and ETH/BTC/BNB stayed at 100% over 9.1 years and 83–92 trades. That is far stronger
evidence for the mechanism than the 4.6-year run provided, not weaker.

**Right half, and it matters more:** the short window understated **drawdown** badly. BTC's real
4h drawdown is **−39%, not −14%**; BNB −38% not −19%; DOGE −74% not −39%. Any position sizing
derived from the 4.6-year figures was roughly 2–3× too aggressive on those three. Quote the
9.1-year drawdown.

✓ count went 7/40 → 8/40 and its composition changed: ADA and DOGE dropped out (drawdown), DOT
and AVAX came in (stability). **Note the Yrs column before comparing two rows** — only BTC/ETH
reach 9.1y; SOL, DOT and AVAX only reach ~6y, so they cover one cycle plus change, not two.
Cost: ~208 requests for 10 symbols at 20,000 bars, roughly 20 per symbol.

What 4h still establishes over 1h/2h is sample size — 44–92 trades vs 17–30 — and it remains
the peak of the timeframe ranking.

Counter-example the ✓ correctly rejects: BNB Trend Follow on 1d shows 93% window stability
and +44.3% CAGR, but −84% drawdown and a +5009% top-end window — one enormous trade carrying
a skewed distribution. Stability alone is not a pass.

### Oct 2026 — Compare columns rebuilt around "is this worth my money"
Dropped **CAGR, 6M, 1Y, Sharpe**. CAGR annualises a return whose window length varies per
symbol (SOL/DOT/AVAX reach ~6y where BTC/ETH reach 9.1y), so it silently compared different
periods; the two trailing windows just restated it over arbitrary cuts. Added **Net P/L**,
**vs B&H**, **PF** and **In mkt** (share of bars with capital deployed). Twelve columns, same
width. ✓ is now an investment test: `net>0 AND edge>0 AND PF≥1.3 AND WR≥30% AND DD≤60% AND
n≥30 AND ≥70% of windows profitable` — 5 of 40 rows pass on 4h. *(Trade floor revised Oct 2026 — see below.)*

`vs B&H` = `(1+net)/(1+bh) − 1`, i.e. how much richer you ended than holding the same coin over
the same window. Adding it produced the most decision-relevant result in this whole study and
**it contradicts the earlier "trade BTC" conclusion**:

| symbol | trades | Net P/L | **vs B&H** | PF | maxDD | In mkt | stable | yrs |
|---|---|---|---|---|---|---|---|---|
| XRP | 73 | +2,186% | **+1,323%** | 3.14 | −36% | 9% | 100% | 8.4 |
| AVAX | 44 | +1,368% | **+595%** | 5.10 | −35% | 7% | 93% | 6.0 |
| DOT | 45 | +129% | **+491%** | 1.95 | −30% | 7% | 80% | 6.1 |
| ETH | 92 | +2,979% | **+259%** | 3.92 | −25% | 13% | 100% | 9.1 |
| ADA | 70 | +108% | **+120%** | 1.71 | −44% | 7% | 80% | 8.4 |
| DOGE | 60 | +4,930% | +103% | 4.13 | −74% | 8% | 87% | 7.2 |
| **BTC** | 89 | +837% | **−51%** | 2.72 | −39% | 13% | 100% | 9.1 |
| LINK | 66 | +732% | **−70%** | 2.86 | −34% | 9% | 7.7 | 7.7 |
| BNB | 83 | +540% | **−99%** | 2.70 | −38% | 10% | 100% | 8.9 |
| SOL | 58 | +187% | **−93%** | 1.95 | −39% | 9% | 93% | 6.1 |

**On BTC, `liqbrk` made +837% over 9.1 years while simply holding BTC made ~+1,800%.** Trading
it halved the outcome. Same on LINK, BNB and SOL. The Sep 2026 conclusion ("BTC is the symbol
that survives every robustness test") was measuring the wrong thing — robustness of the *edge*,
never whether the edge beat the asset. Both are needed; `vs B&H` supplies the missing half.

**But `vs B&H` is not the whole answer either, which is why `In mkt` shipped alongside it.**
`liqbrk` holds capital for only **7–13% of all bars** and draws down −25% to −44% where BTC
buy & hold drew ~−77%. So the BTC row is "half the money for roughly one-eighth the exposure
and half the drawdown" — a worse *return*, a better *return per unit of risk taken*. Which
matters depends entirely on whether the idle 87% of capital has somewhere else to be. Where
`liqbrk` genuinely wins outright is assets that chopped or round-tripped (XRP, ADA, DOT):
sidestepping their drawdowns beats riding them.

18 of 40 rows beat buy & hold. Sharpe was cut rather than kept because PF (trade quality) and
maxDD (path risk) together cover the same ground more legibly for a trade-based system; the
`vol` pill still reports annualised equity volatility if a quick risk read is wanted.

### Oct 2026 — the go-to combo panel, and why its two windows are not symmetric
Compare now measures every row twice: the user's bar count and a fixed **10,000-bar reference**,
both sliced from a single fetch. A panel above the table names one coin+strategy+timeframe as the
go-to, with the reasoning spelled out.

The first attempt applied the same investment test to both windows and **found nothing on 4h at
1,350 bars**. The cause was arithmetic, not merit: 1,350 × 4h is 7 months, `liqbrk` takes ~7 trades
a year on 4h, so the recent window held **3 trades** against a 30-trade floor. Any short window
fails that test by construction, which makes it a broken test rather than a strict one.

The windows therefore carry different burdens, and this is the design point worth keeping:

| window | burden | why |
|---|---|---|
| 10,000-bar reference | **full** test — beats B&H, PF ≥1.3, ≥12 trades on ≤1h / ≥20 above, WR ≥30%, DD ≤60%, ≥70% stability | only window with enough trades to establish anything |
| user's window | **form check** — ≥3 trades, net >0, still beating the coin | confirms it has not broken down; cannot prove an edge |

Ranking is by the **reference** edge over buy & hold. Ranking by the weaker of the two (the first
design) let a 3-trade window decide the order, which is exactly backwards.

Two honesty constraints are built into the panel and must survive any redesign:
- **The windows overlap.** The recent window sits *inside* the reference, so this is not two
  independent confirmations. The panel says so in its caveat box.
- **Stats below the trade floor are muted with a `*`.** Without this a 3-trade "33% stable" renders beside
  the reference's "100%" and reads as a failure rather than as noise.

When nothing qualifies the panel says so and names the closest miss with the test it failed —
it never manufactures a recommendation. On 1w nothing qualifies (0–2 trades per symbol), which is
the correct answer there.

Sample output, 4h / 1,350 bars: **DOGE · Liq Breakout · 4h**, +429.4% vs buy & hold over the
reference across 34 trades, 100% of 15 sliding windows profitable, 8% time in market, −39% max
drawdown; recent form +16.3% (+41.7% vs holding) on 3 trades, flagged as unreadable. Runners-up
XRP and ETH. At 10,000 bars (identical windows) the pick is AVAX at +1,067%.

### REJECTED — do not rebuild
- **Breakeven stops.** BE after +1R: WR **30.2% → 21.3%**, expR +0.143 → +0.019, PF 0.97.
  +1.5R and +2R also worse. Converts fat-tail winners into scratches — same mechanism as
  the 12h hold cap.
- **Chandelier / ATR trailing stop.** 3×ATR from the high: expR **−0.141**, PF 0.68,
  **0/5 positive years**, mean hold 45h → 15h. 4×ATR: −0.085, 1/5.
- **Own-asset trend gate** (rising 50d MA, or close > 200d MA). Amplifies the bear loss.
- **relVol ≥ 3.0.** In-sample +0.226, out-of-sample +0.064. Decays.
- **Tighter exits generally.** 0.5-day trail raises WR to 32.2% but cuts expR to +0.057.
- **Compression-fade and sweep-displacement intraday strategies** (S2/S3 in
  `pytester/session_bt.py`). S3 has a **negative edge before fees** (−0.028R gross). This
  reproduces the three earlier sweep-fade rejections — that is six now. Do not build a seventh.
  **Nov 2026: a seventh was built at the user's request** (ICT's New York Judas swing, research/nyopen/, below). It lost
  before costs too (−0.26% a trade on 772) and did no better than the same rules at other hours. Seven now.
- **Cross-symbol breadth filter** ("trade only when ≥4 of 5 symbols signal the same way").
  Showed +120% CAGR / Sharpe 2.41. It was **look-ahead** — the daily count included symbols
  that signalled later. Causally it is −4.0% CAGR / Sharpe −0.26.

### Structural note
Every filter tested trades win rate against expectancy *except* `lbBrkExt` and the BTC veto.
`lbBrkExt` works because it removes breakouts that barely cleared the pool — those fail
often **and** rarely run. The veto works because it removes a regime rather than trimming
trades. Neither touches the fat tail, which is where the edge lives.

## `liqbrk` research — trend-coin basket, exits, BTC veto, 4y vs full history (Oct 2026) — NOTHING SHIPPED

Research only: `detector.js` defaults, the webapp and the signal bot are unchanged until the user approves a step.
Code: `research/fetch_klines.py` (full Binance history → `research/cache/`, git-ignored), `research/liqbrk_lab.js`
(engine replica — `node research/liqbrk_lab.js parity` must print `PARITY OK`, 64 coin/TF runs trade-for-trade vs
`detector.js`), `research/liqbrk_report.js` → `research/RESULTS_liqbrk_2026-10.md` (all tables). 32 coins: the user's
14 trend coins, 15 added (WIF BONK TAO NEAR AVAX DOGE JUP TIA SEI APT ONDO ENA WLD FLOKI OP), controls BTC ETH LINK.
"Honest" fills = next bar's open ± 0.05% slippage, on top of 0.1%/side fees. Robustness = PF with the top 2% of trades removed.

- **Fills are not the edge.** Close-fill → honest-fill costs PF 1.69 → 1.65 on 2h (26 → 24 coins net-positive).
- **149-bar MA validated, modestly:** honest 2h PF 1.56 → 1.65, median vs B&H +84% → +110% with it on.
- **The exit is not "ATR only".** 86% of trades close on the 1-day-low trail (+157% of total profit); the 4×ATR
  stop closes 14% (avg −8%, −57% of profit) and is a disaster stop.
- **Exits (full history, honest, 2h / 4h, PF w/o top 2%):** current 1.09 / 1.31 · scale ½ at entry+3R 1.17 / 1.34
  (same or better DD, stability 60→67%) · ATR trail from highest close k=4: 1.25 / 1.51 (median net +53→+110% on 2h,
  but median DD −46→−56%, trades held 2.2 → 3.4 days). k is a plateau 4–6 on both TFs, not a spike. "Tighten after +3R"
  (hybrid) did nothing — the late-exit-after-a-pump cost is not fixable by trailing harder.
- **BTC 200-day-MA veto** (only enter while BTC > its 200d MA): the best bear-cycle protection. Walk-forward 2h, cycle A
  2020–22 / cycle B 2023→: PF w/o top 0.96 / 1.09 → 1.39 / 1.19. ATR trail k=4 + veto: 2h PF 2.18, w/o top 1.43,
  median net +118%, DD −50%. On 2h every change improved BOTH cycles; on 4h all did except scale-out in cycle A (1.10 → 1.08).
- **Past coin performance does NOT predict the next cycle.** Spearman ρ(PF, cycle A → cycle B) = **−0.71** (n=12):
  cycle-A losers FET XLM INJ HBAR were cycle-B stars, cycle-A stars AVAX DOGE ETH faded. The top half by cycle-A PF had
  cycle-B median PF 1.37 vs 1.63 for the bottom half. A causal "skip a coin while its last 180/365 days of signals are
  net losing" filter HURT on 2h (net +53 → +9 / +28%) and was mixed on 4h. **Do not pick coins by past liqbrk results.**
- **The user's trend coins are mostly carried by a few trades.** PF without each coin's top 3 trades: < 1 for XLM HBAR
  ARB CFX STRK ZEC RENDER INJ RAY; above 1 for FET (1.36) PEPE SOL. Controls are the most robust (BTC 1.78, ETH 1.65,
  LINK 1.48) but still trail buy & hold. AERO (6 trades, 0.2 yrs) is unusable.
- **The last-18,000-bar (≈4y, from 2022-09) window flatters:** more ✓ rows than full history (ETH PF 1.05 there vs 2.19
  full). Judge on full history; use the 4y window as recent form only.
- **4h is more robust than 2h** on every variant (current PF w/o top 1.31 vs 1.09).

**Part 2 (same file, sections 11–22) — still nothing shipped.**
- **BTC trend gate is a plateau, not a threshold:** BTC above its 50/100/200-day MA and BTC up over 30 days all improve
  both cycles on 2h and 4h (2h PF w/o top 2% 1.09 → 1.22–1.36). "BTC up over the last 24h" does NOTHING (❌ on both TFs),
  although a strong BTC day (+2%…+5%, 5%+) does mark better trades (PF 1.86 / 2.14 vs 1.45 at 0–2%, both cycles).
  The 100-day MA is the middle of the plateau, so it is the one used in the stack.
- **Defaults sit on a plateau:** relVol 1.3, 4×ATR stop and the 5-day SMA barely matter either way; breakout
  extension 0 / 0.5 is clearly worse (it is the filter that makes the system work); a longer MA filter (200–300
  bars) is mildly better on both TFs. Breakeven stops, time stops and post-stop cool-downs all fail (❌).
  Exit "below the prior 2-day low" ≈ the k=4 ATR trail (more return, deeper DD).
- **Entry context (descriptive):** coins already up ≥50% over 30 days make the BEST trades (PF 2.1–3.6, both
  cycles) — momentum, not exhaustion; coins down >50% vs 200 days ago are break-even; coins in their first 90 days
  on Binance lose (PF 0.96). Hour/weekday buckets are not consistent across cycles — treat as noise.
- **Stack ③ = BTC > 100d MA + ATR trail k=4 + skip coins listed < 90 days:** 2h PF w/o top 2% 1.09 → 1.60
  (A 0.96 → 1.96, B 1.09 → 1.50), 4h 1.31 → 1.86; helps your coins, the added coins AND BTC/ETH/LINK. ②c (scale ½ at
  3R instead of k=4) is the lower-drawdown variant.
- **Costs:** 0.2% slippage is survivable; 0.5% slippage kills the CURRENT rules (2h PF w/o top 0.83), ③ survives it.
- **Survivorship (section 21) is the most important result.** On a list fixed in 2021 (≈ top 50 of 2021 incl. LUNA,
  FTT, delisted MATIC/FTM/EOS and the coins that faded), cycle B (2023→) is a true out-of-sample test. One pot, 5–10
  slots: **4h** current 2.8–3.0×, ③ 2.3–2.6×, ②c 2.7–2.9× (CAGR 25–34%, max DD −31…−44%, ②c had no losing
  year) vs **BTC buy & hold 4.9× (CAGR 52%, DD −54%)**. **2h** was ≈ flat (0.9–1.4×). The 100×–1000× portfolio
  figures on today's 32 coins (section 20) are survivorship + hindsight and must not be read as expectations.
  Honest summary: on a list chosen in advance, the improved rules beat holding alts but not holding BTC in a
  BTC-led cycle; what they buy is lower drawdown and ~25–35% invested on average.

## RESEARCH (Oct 2026): five alternative 4h swing strategies vs liqbrk — "version 2" (nothing shipped)

research/v2/ (engine reproduces shipped liqbrk trade-for-trade on all 61 alert coins; honest fills; full 4h history).
Ladder tested on 5 random alert coins with history before mid-2021 (CTSI, KNC, MASK, HBAR, XLM; seed 20261024),
"most consistent" fixed in advance (coin×cycle cells not losing, PF w/o top 2%, window stability, max DD, worst coin):
- S1 simple 20/10-candle channel breakout: PF w/o top 2% 0.60, median coin −88% — fees and false breakouts.
- S2 + 50-day EMA filter and 2.5×ATR stop: 0.61, −78%.
- **S3 volume momentum** (3-day-high breakout, volume ≥ 2×, close in top 30%, rising 20-day EMA, BTC > 50d MA; 3×ATR stop,
  ⅓ at 2R, chandelier 3×ATR): 0.85, +22% — **most consistent of the five → "version 2"**.
- S4 squeeze breakout (BB inside Keltner, fires up; ½ at 2.5R, exit below the 20-EMA): 0.63, −20%.
- S5 "pro" multi-factor (risk-on regime, EMA stack, RS vs BTC, pullback-then-breakout, ADX, candle quality, tiered exits):
  only 53 trades, WR 17%, 0.44 — more filters starved it of trades and left the bad ones. Over-filtering is not edge.
- v1 (shipped liqbrk) on the same 5 coins beat all five: PF w/o top 2% 1.11, median DD −45%.
- Version 2 on all 61 alert coins ≈ v1 overall (PF w/o top 2% 1.02 vs 0.98, 31 vs 29 coins profitable): better in the
  2020-22 cycle (23/35 vs 12/35 coins not losing) and on coins listed before 2023 (1.07 vs 1.00), worse in 2023-26
  (one pot, 10 slots from 2023: 1.5× vs 6.2×). Half-v1/half-v2 from 2020: same 7.4× with DD −44% vs −50%.
  Caveat: v1's BTC-50d gate and leader rescue were chosen with data through 2026, so part of its 2023-26 lead is in-sample;
  S3 was written from standard practice and never tuned. Verdict: **keep v1**; v2 is a candidate second signal for coins
  with ≥ 2 years of history, not a replacement.
- Both strategies are weakest on coins listed since 2023 (v2 PF w/o top 0.81, 9/26 profitable).

## REJECTED (Oct 2026): predicting Binance's top gainers — rotation AND day-trading the volume bursts

Two tests of "scan every coin, buy the ones about to run" (research/rotation/, research/daytrade/). Every Binance
USDT coin incl. delisted ones (661 daily since 2019; 557 hourly since 2023), signals at a candle's close, fills at the
next open, fees + slippage, settings chosen on 2023-24 and judged on 2025-26, random-coin baselines.
- **The signals are real but directionless.** A volume spike / momentum / breakout top-10 contains ~2× more of
  tomorrow's top-10 gainers than random (1.4–1.7 vs 0.7 of 10) — and just as many of the crashes: at ≥ 8× normal daily
  volume the odds of a +30% day (3.4%) and a −20% day (3.3%) are equal and the average next day is −0.9%. The top
  picks then UNDERPERFORM the average coin over the next 7 days in nearly every period.
- **Rotation (hold the top 3 for 1/7/30 days):** loses in every variant; daily switching is destroyed by costs (even
  random picks go to ~0). The equal-weight altcoin universe itself made 1.7× with −95% DD vs BTC 22× (2019→).
- **Day-trading (hourly scan, top 3 bursts, take-profit 5/10/20%, stop 3/5/8%, time stop 4/12/24h):** **0 of 108
  settings made money** in either period — and still 0/108 with flattering fills (same-candle → target, zero
  slippage). The average burst is −0.2% one hour after entry and −0.5% after 24h, only 42% still above entry.
  Restricted to ≥ $50M/day coins: 3/108 then 1/108 profitable; the best in-sample setting (1.09×) did 0.59× unseen.
- **PRE-burst setups on mid/small caps ($1M–$50M/day), held 14–18h** (research/daytrade/preburst_lab.py): squeeze
  breakout, quiet accumulation (volume up, price flat), strength while BTC falls, higher-lows + 72h breakout, volume
  waking after a quiet spell — each × 36 exit settings × BTC gate on/off: **0/36 profitable in every case, in both
  periods.** Same pattern again: "volume wakes after quiet" doubles the odds of a +10% move within 16h (13% vs 6%) and
  doubles the odds of a −10% move (7% vs 3%); the average 16h move is ≈ 0 before costs, so 0.6% round-trip costs decide.
- What works instead is the same breakout idea WITH regime gate, stop and trail on a slower TF (`liqbrk` 4h).
  Do not retry without a genuinely new input (order book, funding, listings news) — not another threshold sweep.

## REJECTED (Oct 2026): SMC profit-taking for `liqbrk` — selling at resting BSL or a major bearish FVG

User question: instead of "½ at +3R, the rest on the 4×ATR stop / 1-day-low trail", take profit where SMC says the coin
falls back. That means resting buy-side liquidity above (swing highs not yet traded through) or a major bearish FVG
(the supply POI shorts sell from). Code: research/smcexit/. `smcexit_lab.js parity` reproduces liqbrk_lab's shipped exit
trade-for-trade on the 61 alert coins, and `smcexit_report.js` writes RESULTS_smcexit_2026-10.md (all tables).

Method:
- Every row uses the shipped entries; only the exit changes. Honest fills, 4h.
- **alert** = the bot's 61 coins on full history. **oos** = 330 other normal spot coins in the cache, mostly 2022 onward.
  Stocks/ETFs, stablecoins and gold are excluded by index.html's own lists.
- Levels are used only from the candle that made them known: swing highs at the zigzag candle that confirmed them
  (4×ATR), FVGs at the close of their third candle (≥ 0.5×ATR tall). A trade's target is fixed at the signal close.
- Every SMC rule is run against a **control** that removes the SMC information: the same coin's target distances drawn at
  random, or fake FVGs placed 1–2 ATR away from the real ones.
- To ship, a rule must make more coins richer than poorer, cut drawdown on more coins than it deepens, keep PF at least
  shipped in both halves of each coin's history, and beat its control. All four must hold on BOTH universes.

**Nothing passed.**
- **BSL is fuel, not a ceiling.** Inside liqbrk trades, after a sweep price fell 1 ATR before it rose 1 ATR 53% of the time,
  vs 62% at plain levels (oos 58% vs 65%). The next day was weaker than at plain levels on only 21/53 and 61/207 coins.
- **"½ at the nearest BSL" really means "½ almost at once"**: 96% of entries have one, a median 0.6R up.
  - Win rate rises 37% → 45% and median DD improves −53% → −45%.
  - But PF falls 1.39 → 1.35 (oos 0.89 → 0.83).
  - Random levels at the same distances beat it on both universes, so the BSL adds nothing.
  - Selling ALL there: alert PF 1.16.
- **Bearish FVGs** are a coin flip as turning points: −1 ATR came first 64% vs 62% at plain levels.
  - Three FVG exits were tested: ½ there; ALL there; and +3R½ with the rest out when price taps one and closes back below.
    All three beat their controls 6/6, so they are the only SMC input with any information.
  - Against shipped they are not stable. Alert PF 1.42 / 1.38 / 1.40 vs 1.39, but the first-half PF is
    1.278 / 1.237 / 1.240 vs 1.281.
  - They fail the both-halves test on the bot's coins.
  - Closest candidate if ever revisited: "+3R½, rest also out on a bearish-FVG tap that closes back below".
    oos PF 0.92 vs 0.89, but its fake-FVG placebo scores nearly the same (Σ −74.4 vs −73.7).
- **Read the oos rows with care.** liqbrk loses on those coins (PF 0.89), so any rule that exits sooner "improves" them.
  That is why the controls decide there, not the shipped row.
- Read as places to SHORT, the event study says the same thing: no more fall-back than at any level.
- **Don't retry SMC exits without a distance-matched control.** A level that is merely close to the entry always looks
  like it "raises the win rate".
- **Paired by coin (RESULTS §5), the closest one is luck.** "½ at the nearest FVG" left each alert coin +2.3% richer over
  its whole history (95% range −2.0% … +7.1%), and oos coins +0.2% (−1.0% … +1.5%). It keeps the same trades as shipped;
  only 19% of first-half sales move.
- **What the BSL rows really measured is WHEN half is sold** (RESULTS §5, plain levels, no SMC). On the alert coins:
  - ½ at +0.5R / +1R instead of +3R: win rate 54% / 43% (vs 37%), median DD −44% / −45% (vs −53%), smaller on 53 / 46 of 61 coins.
  - The money is statistically unchanged (per coin +3.1% / +2.7%, both 95% ranges include zero); PF 1.39 / 1.36 vs 1.39.
  - **Measured, NOT shipped.** It needs the 5-slot book test and the user's decision. +3R is wired into the engine
    (`lbScaleR`), the bot's messages and journal, and the page's book replay.

## RESEARCH (Oct 2026): 15m vs 4h on the 103-coin Compare list, last 4 years — 4h stays

User question: does any strategy do better on 15m than on 4h, and what are the top 10 performers on each, ✓ or not?
research/tfcmp/: `fetch.js` pulls klines the way the app's fetchKlines does, and `tfcmp_report.js` writes
RESULTS_tfcmp_2026-10.md.

Method:
- Window 2022-10-28 → 2026-10-28 on both timeframes, `CMP_DEFAULT` (103 coins), all four Compare strategies.
- It is the Compare tab in date mode: the warm-up comes out of the window, fills are at the signal close, 0.1% fee a side.
- The stats are the app's own `pathStats`, read out of index.html.
- A browser check (the real page, fed the same candles) matched 32/32 Compare rows.
- 60 coins have the full 4 years; the top-10 tables rank only those.

Result: **no strategy is better on 15m.** Per coin, 15m ended with this much more money than 4h on average:
Liq Breakout −23%, Trend Follow −4.5%, Turtle −0.4%, BTC Cycle −1.0%.
- **liqbrk is a 4h system.**
  - On 15m: 22 trades a coin a year instead of 6, and the median win rate is 28% instead of 41%.
  - 0.05%/side slippage costs a median 9.2 points instead of 3.5.
  - Profitable on 52 of 102 coins vs 68, median net +1.5% vs +21%, and 15m beat 4h on only 33 coins.
- **BTC Cycle is the same system on both** (daily on every chart): the same trade count on 102/102 coins, and within 5 points
  of net on 94.
- **Turtle and Trend Follow are a coin flip** between the two (15m better on 51/49 and 44/54 coins).
- **The unfiltered top 10s** (by net P/L, as asked) are mostly the same few long trend holds on both timeframes: ZEC Turtle
  +2,278% (15m) / +1,166% (4h), RAY, NEAR, AR, INJ and TRX on BTC Cycle or Trend Follow. 15 of the 20 rows have 1–9 trades.
- **With the app's trade floor**, 9 of the 4h top 10 are liqbrk (FET +663%, HBAR +489%, XLM +348%, CFX, SOL, BCH, BTC, STX,
  ETH), with a median max DD of −27%. Only 6 of the 15m top 10 are liqbrk, and that list's median max DD is −54%.

## RESEARCH (Nov 2026): liqbrk's BTC gate on 15m — keep it; one refinement measured, NOT shipped

User question: on 15m (Chart, Compare, e.g. the Top 50 gainers over the last 3 months, or Alerts), is "BTC above its
50-day MA" logical for a trade that lasts about a day, and what would be? Research only: detector.js, the webapp and the
bot are unchanged. research/liqbrk15m/: `fetch15.js` (full 15m history, 103 coins, to 2026-11-05), `gainers.js` (the Top 50
gainers button's own list), `lab15.js` (`parity` / `run` / `scenario`), `report15.js` → RESULTS_liqbrk15m_2026-11.md.

Method:
- The user's 103-coin Compare list, full Binance 15m history (BTC and ETH from 2017-08), the shipped signals and exits.
  Each variant changes ONE thing: which candles a buy may be taken on.
- The replica reproduces detector.js trade for trade: 206 coin runs, 27,061 trades (shipped gate and no gate).
- Stats are the Compare tab's own `pathStats`. Two-year blocks (2018–20, 2021–22, 2023–24, 2025–26), an equal-money basket
  per block, a year-shifted placebo, and label-shuffle tests inside each block (the count-matched control).

Results:
- **No gate, 15m breaks even:** 16,265 trades, PF 1.00, median coin −18% at a −66% median drawdown.
- **The 50-day gate is logical on 15m too.** It is a regime read, not a timing signal, and a breakout's odds depend on
  the regime at any horizon.
  - The trades it blocks average −0.42% against +0.24% for the ones it keeps. Chance gives that gap < 0.02% of the
    time, and kept beat blocked on 75 of 99 coins.
  - The gain sits in the weak-BTC markets: basket 2021–22 −6% → +22% (max DD −33% → −13%), 2025–26 +4% → +15%. Little
    change in the 2023–24 bull. It cost money in 2018–20 (thin: 3 coins in that basket).
  - With it: PF 1.09, median coin +3.6%, more money than no gate on 72 coins and less on 31. The year-shifted placebo
    does not reproduce the gain.
- **Faster BTC reads alone are worse** (BTC over its 5-day MA, over its 149-bar MA, up on the day): they let the bear
  markets through. Loosening the gate (shipped OR BTC over its 149-bar MA) is worse in every block.
- **Refinement, measured and NOT shipped: ALSO require BTC above its own 149-bar MA** (the MA the coin must clear,
  ≈37h on 15m).
  - It blocks another 11% of the trades the gate keeps. Those were worse in all four blocks (0.66 points a trade;
    chance 0.3%).
  - +0.22% → +0.29% a trade; more money on 64 coins and less on 34 (+5.8% per coin).
  - Every short MA from 1 to 5 days helps (a plateau). Coin by coin it is thin (blocked worse on 43 of 73).
  - Untested on 4h, where 149 bars is ~25 days.
- **The +50%/30-day leader rescue does nothing on 15m:** 174 trades, no better than the ones blocked (chance 15%). It
  stays because it is the 2h/4h finding.
- **15m stays weak even with the best gate:** win rate 29%, PF without the top 2% of trades 0.79, median DD −53%, and
  the median coin makes −3% after 0.05% slippage. 4h stays the timeframe (the Oct 2026 entry above).
- **The user's case (today's Top 50 gainers, last 3 months, a 15m Compare in date mode):**
  - No gate: 22/50 coins profitable (PF 1.24). Shipped gate: 27/50 (PF 1.51). With BTC's 149-bar MA too: 35/50
    (PF 1.62).
  - The 73 trades the gate removed averaged −2.69%, most of them in the last two weeks as BTC slid under its 50-day MA.
  - At ~8 trades a coin, no row clears the 12-trade ✓ floor.

## RESEARCH (Nov 2026): a 15m strategy that makes money — the 4h breakout read on 15m candles (NOT shipped)

User request: "there must be some strategy which actually makes money on 15m". Research only: detector.js, the webapp
and the bot are unchanged. research/s15/: `s15_lab.js` (`selftest` / `run` / `ROBUST=1 run` / `scenario`), `flow.js`
(order flow), `s15_report.js` → RESULTS_s15_2026-11.md. Data: the 103-coin list, full 15m history to 2026-11-05
(research/cache/lb15, and lb15t with taker-buy volume via research/liqbrk15m/fetch15t.js).

Checks:
- `selftest`: the 15m machines reproduce liqbrk_lab's shipped indicators and trades exactly.
- The 4h system run on 15m candles, buying only at 4h closes (`H4c`), reproduces the 4h chart: 2,930 trades each,
  PF 1.72 each.

Why the shipped 15m Breakout is weak: three rules count CANDLES, so on 15m they are different and jumpier than the 4h
rules that carry the edge.
- The volume test reads ONE 15m candle against its daily average.
- The stop is 4× the 15m range, inside ordinary intraday noise.
- The trail sells on any 15m close under the prior day's low.
- Shipped: median coin +3.6% (−11% at 0.10% slippage a side), win rate 28%, PF 1.09.
- Judging volume over the last 4 hours alone: +10.1%, better in every block.
- Converting the decisive break to 4h ATR as well starves it: a 15m first close through the high almost never clears
  it by a 4h ATR.

Results (whole history, median coin net / at 0.10% slippage / coins profitable / win rate / PF / median DD at 4h marks):
- **`H4e`, the 4h rules on 15m, buying at the first 15m close where the forming 4h candle already qualifies** (exits
  stay 4h): +23.8% / +18.0% / 65 of 103 / 38% / 1.52 / −47%.
  - Positive in all four two-year blocks and both coin halves; a 3–5×ATR stop barely changes it.
  - The 4h chart itself: +24.7% / +20.8% / 69 of 103 / 40% / 1.72 / −39%.
  - So it makes about the 4h money with 43% more trades, entries up to 3¾h earlier, and a deeper drawdown.
- `Vsxb`, the 15m rules with volume over 4 hours, a 4h-ATR stop, the trail judged at 4h closes and BTC also above its
  149-bar MA: +21.5% / +3.4% / 55 of 103 / 37% / 1.47 / −51%, ✓ on 23 coins.
  - It trades twice as often as 4h, so slippage hurts it, and it is weakest in 2025–26.
  - Slower settings (8h volume, an 8h-close trail) do better: the edge sits at the 4h-to-daily scale.
- Retest entries (a limit buy at or halfway back to the broken level) give better-priced trades but miss the runners.
  Halfway back, else at market after 24h: +18.2%.
- REJECTED:
  - Order flow, Binance taker-buy share (entry candle, 4h, 1 day), plus trade count and trade size: nothing rises
    steadily by quintile. The one hint (the most seller-heavy fifth over 4h doing worst) is chance in a within-block
    shuffle (10–19%, before allowing for ~20 tries).
  - Buying a sweep-and-reclaim of the prior day's low in an uptrend: 26,428 trades, PF 0.95, median coin −26%.

Verdict:
- 15m makes money only when it trades the 4h-scale breakout; the 15m chart times the entry but adds no edge of its own.
- Holds that make money last ~2½ days. Minutes-to-hours trades lose to the ~0.2–0.3% round trip.
- If shipped, `H4e` is the candidate (or `H4c`, which on a 15m chart is exactly the 4h system).

## RESEARCH (Nov 2026): the BTC flush playbook — buy the alts' flush, in two modes (NOT shipped)

User idea: "in bad markets BTC suddenly drops hard (big red 15m candles), then from a POI it jumps a little, and smaller
coins and recent gainers jump up more". Research only: detector.js, the webapp and the bot are unchanged.
research/flush/: `flush_lab.js` (`events` / `run [grid]` / `bid` / `bidgrid`, with `GOOD=1` for the good-market leg and
`UNIV=dead` for the dead coins), `flush_report.js` → RESULTS_flush_2026-11.md. Data: the 103 coins plus 171 delisted or
collapsed coins (research/cache/lb15dead via `fetch15.js DIR=lb15dead`, LUNA cut at 2022-05-14), full 15m history.

The flush (set from the trading logic before any result was seen):
- BTC's 15m close ≥ 1 daily ATR under its 2-hour high, on a red candle.
- A 15m volume ≥ 3× the day's average.
- The low takes out the 3-day low.
- About 8 a year in each market regime.

Results (0.1% fee + 0.15% slippage a side; a limit fills at its own price; a fill candle that also reaches the stop
counts as stopped):
- **Buying once BTC "jumps a little" is too late.** The trigger was a green close above the prior high, ≥ 25% back up.
  - By then BTC is a median 2.3% off its low and the alts 3.6%; afterwards they drift sideways and down.
  - −0.6 to −1% a trade, for BTC itself, recent gainers, the coins that fell most, the smallest, and every nudge.
- **Bad market (BTC under its 50-day MA): bid deep.** Limit buys ¾ of each coin's daily ATR under its price, valid 2h,
  on the 5 liquid coins that fell most in the flush (20% of the pot each). Take-profit +½ ATR, stop −1 ATR, out after 4h.
  - +2.39% a trade, 80% winners, 18 of 20 flushes positive; +3.40% with the dead coins.
  - Bids of ½ ATR or shallower, and market buys (+0.05%), make nothing.
  - The same bids at random bad-market times: −0.48%.
- **Good market (BTC over its 50-day MA): buy at once.** Market buys at the flush close on the same 5 coins, same exits.
  - +1.79% a trade, 73% winners, 50 of 68 flushes positive.
  - Positive under every nudge (flush size, volume, POI, take-profit, stop, hold), in both halves, with the dead coins.
  - +1.42% at 0.5% slippage a side.
  - The same buys at random good-market times: −0.18%.
- **Both modes together** (103 coins, 2017–2026):
  - 88 flushes, +1.88% a trade, the pot ×3.87 (+16% a year), max drawdown −8.5%.
  - With the dead coins: ×4.41, −11.8%. At 0.5% slippage: ×2.79.
  - Every year positive but 2022 (−3%).

Limits:
- About 10 flushes a year, so the pot is idle more than 99% of the time.
- It needs a reaction within minutes of a 15m close; GitHub's scheduler starts the bot hours late.
- 15m candles cannot show a crash's order book.
- Everything here is a backtest.

### Follow-up (Nov 2026): the layered version, run as a real portfolio (NOT shipped)

User: "make a deep logical layered strategy like a world-class trader would … and give actual backtested results".
`research/flush/pro_lab.js` (`prep` / `run` / `walk` / `final`) → RESULTS_pro_2026-11.md; `gen_dash.js` writes the
visual report's data files.
- **The backtest.**
  - One pot, simulated as a portfolio: cash and coin quantities, valued every 15 minutes from 2017-09-01 to 2026-11-05.
  - The 274 coins, dead ones included.
  - A limit order fills at its price, never better, and the stop comes first inside a candle.
  - 0.1% fees; 0.15% slippage on market orders, stops and timed exits.
  - Drawdown is read from the 15-minute marks, which is stricter than the first study's.
- **Seven layers from the trading logic:** regime, event, β-dislocation selection with a news filter, a 3-order ladder,
  risk sizing, scale-out with breakeven and a 6h hold, and a kill switch.
  - Together: +2.25% a trade but only ×1.30, because the sizing kept 18% of the pot at work.
  - Ablations: the regime split and the flush carry the edge. Mode A everywhere makes +1.21% a trade, random coins
    +1.85%, random times −0.21%.
  - Ranking by dislocation does worse than the plain drop.
- **Layers chosen on 2017–2021 only**, one at a time, kept only if they raised both the average trade and CAGR ÷ max DD.
  - Only the **scale-out** passed: ½ at +½ ATR, stop to breakeven, the rest at +1 ATR.
  - Dropped: the news filter, dislocation, the ladder, a wider mode-B stop, a 6h hold, the kill switch and risk sizing.
- **Final** (the simple playbook plus the scale-out):
  - 89 flushes, 374 trades, +2.35% a trade, 75% winners, PF 3.17.
  - ×5.36 (+20.1% a year), max DD −12.3%.
  - 2022–2026, never seen: +12.2% a year, DD −9.3% (simple version: +11.1%, −8.6%).
  - Stress: 1% slippage ×2.18 (DD −21.8%); the 103 coins only ×4.88; random times ×0.39.
  - Bootstrap of whole flush paths: CAGR +12.5% / +19.9% / +28.0% (5th / 50th / 95th percentile), no losing runs. Max
    drawdown −8.4% / −14.2% / −23.4%, so the real −12.3% is a fairly kind draw.
  - Corrected Nov 2026: the first bootstrap, random coins and random times were drawn from a looping generator
    (CLAUDE.md, `research/rng.js`). They showed a −12.5% worst-5% drawdown and random coins at +1.27%.
  - BTC buy & hold over the same span: ×16.1, DD −84%.

### Follow-up (Nov 2026): the flush playbook vs the 4h liqbrk book (NOT shipped)

User: "compare this with our 4H liqbrk". `research/flush/vs_liqbrk4h.js` (`parity` / `run` / `report`) →
RESULTS_vs_liqbrk4h_2026-11.md.
- **Setup.**
  - liqbrk is liqbrk_lab.js (shipped rules, honest next-open fills) in the trading book: 5 slots of 20%, the highest
    relative volume first.
  - The book reproduces the v2 study's one-pot result exactly (×13.52 / −66.2% / 1,068 trades from 2020).
  - Same $1M-a-day floor and 0.15% slippage for both strategies; 1 Sep 2017 → 5 Nov 2026.
- **Results.**

  | | pot | a year | max DD |
  |---|---|---|---|
  | Flush | ×5.36 | +20.1% | −12% |
  | liqbrk, the 65 alert coins | ×15.1 | +34.6% | −70% |
  | liqbrk, the 103 Compare coins | ×39 | +49% | −65% |
  | BTC held | ×17.1 | +36% | −84% |

  Per unit of drawdown the flush earns about 3× liqbrk (1.63 vs 0.49).
- **liqbrk needs survivors.**
  - On every coin that traded, the 171 that later died included, the same book ends at ×0.02: −87% / −60% / −90% in
    2022–24.
  - 47% of its signals were on coins that later died, and the loudest breakout goes first.
  - The flush barely notices dead coins (×5.36 with, ×4.88 without).
- **They hardly overlap.** Monthly correlation 0.09 with the alert-list book; the flush vs BTC is 0.00.
- **One pot works best.** liqbrk is in the market 41% of the time, and with the flush on its idle cash (87% of full size on
  average) the alert-list pot goes ×15.1 → ×57.6 at −69% instead of −70%. A 50/50 split instead: ×12.0 at −41%.

## RESEARCH (Nov 2026): three 15m strategies around the New York open — none worth adding (NOT shipped)

User: "make 3 new ones … best for 15 mins … people trade before or in the first hour of the New York open with SMC,
try one that way, backtest and check if any give consistent results". Research only: detector.js, the webapp and the
bot are unchanged. research/nyopen/: `ny_lab.js` (`run`, with `gross` / `fut` / `slip2` cost modes; `diag`),
`ny_report.js` → RESULTS_nyopen_2026-11.md.
- **Setup.**
  - 274 coins (103 + 171 dead), full 15m history, 2018–2026.
  - New York clock with US daylight saving, weekdays, long only.
  - Rules fixed before any result was seen; each variant changes one thing.
  - Fills as in the flush study. 0.1% fee, plus 0.05% slippage (coins ≥ $100M a day) or 0.15% (the rest).
- **S1 Judas swing (ICT New York morning model) — REJECTED.**
  - The rule: the overnight low (00:00–08:30 ET) is swept in the 08:30–11:00 kill zone. A 15m close then breaks the last
    swing high before the low, with a bullish FVG. Limit buy at the gap's midpoint, stop under the sweep low, target
    the overnight high if ≥ 2R away, out at 16:00 ET, daily bias up.
  - 772 trades, 29% winners, −0.58% a trade (−0.26% before costs).
  - All 13 variants lose after costs: London/Asia lows, 09:30–11:00 / 07:00–10:00 / Silver Bullet windows, gap-top or
    shift-close entry, 2R/3R targets, BTC bias, out at 12:00.
  - The same rules 6/12/18h later do as well or better.
- **S2 opening-range breakout on the coins in play (Zarattini & Aziz) — REJECTED.**
  - The rule: the top 5 coins by relative volume of the 09:30–09:45 ET candle; green ones get a stop-buy at its high,
    stop at its low, out at 16:00.
  - 4,139 trades, −0.65% a trade (−0.18% before costs).
  - Worse than 5 random coins (−0.51%), and no better at the 00:00 UTC or London opens.
- **S3 the 08:30 ET macro candle — real-looking, too small.**
  - The rule: BTC's 08:30 candle is ≥ 2 × the 15m ATR on ≥ 3 × the slot's volume, green, closing in its upper half. Buy
    at its close, out at 11:00 ET.
  - 41 events in 8.8 years.
  - Before costs ETH makes +0.72% and the 5 most liquid alts +0.59% a trade. The same candle at random times makes
    +0.17% / +0.16% (permutation p 0.023 / 0.058; first reported as 0.010 / 0.033 from a looping generator). BTC is
    not significant (p 0.16).
  - It shows again at 10:00 ET (never used to design it; p ≈ 0.03, 19 events). It does not show at 14:00 ET (FOMC).
  - After spot costs ETH makes +0.39% a trade: about +1.8% a year with the whole pot on it.
- **The clock.** BTC and ETH move less than ±6 bp in each New York half-hour from 08:30 to 11:00 ET. None is
  significant, and the signs flip between 2018–21, 2022–23 and 2024–26. The open adds volatility, not direction, so
  daily NY-open routines pay 20–50 bp a round trip for nothing.
- **The 15m edges found so far are events:** the flush playbook (~10 a year) and this macro candle (~5 a year). `H4e`
  (research/s15/) is the 4h breakout read on 15m candles.

## RESEARCH (Nov 2026): the user's 15m SMC continuation pattern — real, but flat on the user's coins (NOT shipped)

User, with a chart: "major higher highs then sudden drop and sudden up move and close above the last major highest
high … comes back to a POI in sudden up move … less stop loss and high RR … the liquidity on HTF will be the context …
would not have very less trades". Research only: detector.js, the webapp and the bot are unchanged.
research/smcpoi/poi_lab.js (`run [round2…round8|final] [gross|slip2]`, `report`) → RESULTS_smcpoi_2026-11.md.
- **Setup.**
  - 273 coins (103 + 171 dead, LUNA cut at its collapse), full 15m history, 2018–2026. A coin counts on days it
    trades ≥ $5M (30-day average).
  - Fills: a limit buy fills only when price trades below it, and the stop counts first on the fill candle.
  - Costs: 0.1% fee a side, plus 0.05% / 0.15% slippage on stops and timed exits.
  - Control: each trade's exact order (depth, stop, target) placed at 20 random times on the same coin.
  - 8 rounds, about 80 variants. Both halves (2018–21 / 2022–26) were printed every round, so 2022–26 is not a
    pristine test.
- **The final rules (round 8).**
  - Structure: a 3-ATR zigzag on 15m, with the last two highs and lows rising.
  - The drop trades below the last higher low within 8h of the high. A 15m close above that high follows within 6h of
    the sweep low.
  - HTF liquidity: the drop took the previous day's low, or the previous day's high is untaken above the up move.
  - POI: going down from the top of the up move, the first FVG whose middle still pays ≥ 2R to the move's high. A
    limit buy rests there for 12h.
  - Stop 0.1 ATR under the sweep low, traded only if it is 1–5% below the entry. Target the move's high; out after 24h.
- **Results (spot costs).**
  - 459 trades (52 a year), 36% winners, +0.40% a trade (+0.70% before costs, +0.31% at double slippage).
  - 2018–21 +0.34% (146), 2022–26 +0.43% (313).
  - Its orders at random times make −0.22% (bootstrap p < 0.001).
  - A 5-slot pot at 20% a trade: ×1.37 in 8.8 years (+3.6% a year), max drawdown −8%.
  - **On the user's 103 coins: 237 trades at −0.03%.** The coins later delisted made 222 at +0.87%. No stop size
    rescues the user's coins.
  - The selective version (the shallowest gap ≥ 2R, stop 1–5%): 10 trades a year at +1.06%. On the user's coins it
    made +0.44% on 35 trades (p 0.25).
- **What made it pay:**
  - the HTF context;
  - a V-shaped up move bought at its first gap;
  - a stop of at least 1%. Under 1%, fees and slippage are a third of the stop or more, and those trades lost in both
    halves in every version.
- **Rejected along the way:**
  - the stop under the gap (stopped out ~80% of the time);
  - deep POIs (the order block, 79% of the move);
  - fixed 2R / 3R / 5R targets;
  - the New York morning only;
  - 4h pools as the context;
  - a confirmation close above the gap;
  - selling half at +1R (win rate 56–63%, less money).
- **Why not shipped:**
  - it is flat on the coins the user trades;
  - it is small (+3.6% a year on all coins);
  - about 80 variants were tried;
  - it needs a limit order within minutes of a 15m close, which the hours-late GitHub bot can't place.

## RESEARCH (Nov 2026): sudden runs and liqbrk's market gate — the INIT case (NOT shipped; one change proposed)

User, with INIT/USDT 4h at +79% in 24 hours: "No strategy out of all still are able to detect and alerts and trade for
these kind of sudden runs". Research only: detector.js, the webapp and the bot are unchanged.
research/latelead/latelead_lab.js (`fetch`, `case INIT`, `run`, `report`) → RESULTS_latelead_2026-11.md.
- **What happened on INIT (4h, on the alert list).**
  - The +30% breakout candle passed every chart rule at its close (0.1694). The market gate blocked it: BTC was −8%
    against its 50-day MA and INIT was +44% over 30 days, short of the +50% leader rescue.
  - One candle later INIT was a leader, but that close was no longer the first close above the 2-day high, so the
    fresh-breakout rule blocked it.
  - Two candles on (13:30 IST, 10 Nov) the close was over the 2-day high but not by 1 ATR (0.2228 against 0.2323): no
    buy.
  - From there the rule buys the next fresh breakout through the leader rescue: a late buy, far above where the run
    began.
- **Setup.**
  - The shipped rules (research/liqbrk_lab.js; parity with detector.js re-checked on the 65 alert coins, 1,814 trades)
    with one entry change each. Signal at a 4h close, bought at the next open; 0.1% fee, 0.15% slippage.
  - Three coin sets: the 65 liqbrk 4h alert coins (Binance 4h to 2026-11-10); the 103-coin list; the 103 plus 171
    delisted coins (4h from the 15m files, to 5 Nov 2026, ≥ $1M a day). Numbers below are in that order.
  - A change is judged by the trades it ADDS or DROPS, not by the pot: buying every shipped trade one candle late
    moves the alert-list pot from ×12.6 to ×28.7, only through which trades find a free slot.
- **Buying more of the sudden runs: REJECTED.** Trades each change adds (average per trade, count):
  - a +30% day counts as a leader (buys INIT's breakout candle): −11.14% (53) / −3.33% (33) / −8.64% (194).
  - a +20% day counts as a leader: −8.07% (108) / −2.72% (84) / −7.59% (409).
  - no market gate: −2.91% (529) / −1.21% (755) / −3.39% (1649).
  - a gate-blocked breakout may buy one candle later if the gate has opened: +4.73% (19) / −0.78% (35) / −7.88% (63).
  - …within 3 candles: −0.44% (49) / −1.52% (90) / −4.20% (164).
  - Only "one candle later" on the hand-picked alert list is positive, on 19 trades; both wider sets say no. After a
    pump the 4×ATR stop is 20–25% away, so each failure is expensive.
- **The shipped leader rescue already buys some sudden runs, late, and they lost on average.** Shipped trades by why
  the gate let them in:
  - BTC over its 50-day MA: +1.84% (1749) / +2.29% (2702) / +0.79% (5022).
  - leader, and already one a day earlier: +1.51% (25) / +0.68% (27) / −2.18% (87).
  - leader only through the last day's move (a pump): −2.67% (37) / −2.15% (39) / −4.19% (128); from 2022 −4.92% /
    −2.43% / −5.61%. Bootstrap: at or above the ordinary trades' average in 19.8% / 10.0% / 5.3% of draws.
  - A buy within a day after a gate-blocked breakout (INIT's next signal): 9 trades, −14.43% / 12 trades, −9.49% / 22
    trades, −13.26%. On the alert coins after a blocked +20% day: INJ −32%, SAND −15%, PHA −25%, BICO −29%.
- **PROPOSED, not shipped: the leader rescue needs the coin to have been a leader one day earlier too** (the same
  +50%/30-day test read 1 day back; no new threshold).
  - Drops 37 / 39 / 128 trades averaging −2.67% / −2.15% / −4.19%.
  - Every trade: +1.75% → +1.90% / +2.22% → +2.28% / +0.62% → +0.74%. PF without the best 2%: 0.97 → 1.01 / 1.17 →
    1.19 / 0.80 → 0.83. Coins better / worse: 22 / 4, 27 / 7, 81 / 21.
  - "No rescue after a +15% / +20% / +30% day" does about the same (a plateau), and so does no rescue at all.
  - Limits: 37–128 dropped trades in nine years, and before 2022 they were about break-even. On the alert coins alone
    the evidence is weak (the bootstrap above). Both ideas were written after looking at INIT. The Oct 2026 study that
    shipped the rescue used 32 coins.
  - If approved: ALGORITHM.md's liqbrk block first, then one line in detector.js's `leadOk`, lab parity, and
    `RULES.liqbrk` in signal-bot.js bumped so positions re-baseline with one note.

## REJECTED (Nov 2026): the weekly 9 MA as liqbrk's market gate — BTC's, or the coin's own

User: "Instead of btc daily MA rule, backtest if we change condition to above 9MA on weekly chart". Research only:
detector.js, the webapp and the bot are unchanged. research/weekgate/weekgate_lab.js (`run`, `report`) →
RESULTS_weekgate_2026-11.md. Set-up and coin sets as research/latelead/ (the 65 alert coins on Binance 4h to
2026-11-11 / the 103-coin list / the 103 plus 171 delisted; numbers below are in that order).
- **The gate.**
  - Weeks run Monday 00:00 UTC. Live reading (what the chart shows): BTC's price over (price + the last 8 weekly
    closes) ÷ 9. Finished-weeks reading: the last weekly close over the MA of the last 9, changing once a week.
  - Nothing later than the candle's own close is read; checked against a brute-force weekly table on 19,908 BTC
    candles.
  - It is nearly the 50-day gate: open 51% of 4h candles since 2018 (the 50-day 52%), and the two differ on 4%.
- **The swap (live reading, leader rescue kept).**
  - Average trade: +1.72% → +1.57% / +2.22% → +2.22% / +0.62% → +0.49%.
  - It adds 42 / 57 / 118 trades averaging −1.22% / +1.22% / −3.65% and drops 46 / 70 / 106 averaging +4.80% / +1.38%
    / +2.04%.
  - Bootstrap on the added and dropped trades: no worse than shipped in 5% / 42% / 0% of draws.
  - By half: before 2022 +0.74% → +0.86% / +3.05% → +3.19% / +2.23% → +2.15% (level); from 2022 +2.07% → +1.83% /
    +1.90% → +1.84% / −0.09% → −0.25% (the 50-day ahead on all three).
- **Finished weeks only** is worse (no worse than shipped in 2% / 1% / 1% of draws): it reacts up to a week late and
  drops 303 / 477 / 730 trades averaging +1.58% / +1.51% / +0.19%.
- **Other lengths** (average trade on the alert coins): weekly 5 / 7 / 9 / 12 / 20 → +1.51% / +1.72% / +1.57% / +1.61%
  / +1.36%, against +1.72% shipped. A flat top at 7 weeks, which is the 50-day's length; everything is within about 0.4
  points a trade, on all three sets. Both gates at once, or either, change nothing.
- **The other reading: the COIN over its own weekly 9 MA.**
  - In place of any BTC rule: +1.72% → +1.26% / +2.22% → +1.94% / +0.62% → −0.18% (no worse than shipped in 2% / 1% /
    0% of draws).
  - In place of the leader rescue (BTC over its 50-day MA, or the coin over its own weekly 9): it adds 254 / 355 / 829
    trades averaging −2.09% / −1.15% / −4.02%.
  - This is the own-asset trend gate again (REJECTED above), and the same trades research/latelead/ found the BTC gate
    right to block.
- **INIT.** At its blocked breakout BTC was −7.2% against its weekly 9 MA and −8.4% against its 50-day MA: both gates
  shut. Only INIT's own weekly 9 MA (+32%) would have opened.
- **Caveat.** The 50-day length was chosen in Oct 2026 on 32 of these coins, so part of its small lead is hindsight.
  That argues against reading the gap as proof, not for switching.
- **Verdict: keep the 50-day gate.** A weekly 9 is the same gate made slightly slower. Don't re-test weekly MAs of BTC
  or of the coin as the gate.

## RESEARCH (Nov 2026): liqbrk after INIT's −41.7% stop-out — the leader rescue and a stop with no limit (both changes SHIPPED Nov 2026)

User: "The last trade that happened actually got stopped out at -41% no trader would trade like that ig, there are
things still wrong in the strategy". The study itself changed nothing. The user then approved both proposed rules
("Yes go with proposal no breakout buy while btc under MA and no buy with more than 25% Stop") and they are shipped:
see the Nov 2026 block at the top of the liqbrk section. "Shipped" in the numbers below means the Oct 2026 rules.
research/stopcap/stopcap_lab.js (`run`, `report`) → RESULTS_stopcap_2026-11.md. Set-up and coin sets as
research/latelead/ (the 65 alert coins on Binance 4h to 2026-11-11 / the 103-coin list / the 103 plus 171 delisted;
numbers below are in that order).
- **The trade.** INIT 4h, bought at the 21:30 IST close of 10 Nov 2026 at 0.273 after +120% in three days, stopped out
  a day later at −41.7% (journal).
  - The entry: BTC was under its 50-day MA, so only the leader rescue could buy. INIT was +131% over 30 days, and +10%
    a day earlier.
  - The stop: 4 × ATR with the ATR at 10.4% of the price, so 42% under the entry. No rule limits that distance.
  - BTC last closed over its 50-day MA on 2026-10-23. So all 4 liqbrk 4h buys on the alert list since the journal
    began (24 Oct) came through the rescue, and all lost: INIT −2.0%, PARTI −26.5%, PARTI −11.1%, INIT −41.8% (this
    lab's fills).
- **The leader rescue loses.** It lets in 63 / 66 / 215 trades averaging −1.63% / −0.99% / −3.38%.
  - Before 2022: +0.76% / −1.72% / −0.79%. From 2022: −3.10% / −0.74% / −4.43%. Every shipped trade, for scale: +0.74%
    / +3.05% / +2.23% and +2.07% / +1.90% / −0.09%.
  - On the alert coins by year (trades, average): 2020: 9, +4.9% · 2021: 15, −1.7% · 2022: 8, −5.0% · 2023: 2, +28.6%
    · 2024: 1, −21.6% · 2025: 12, −7.3% · 2026: 16, −1.8%. It catches the early-cycle leaders it was shipped for
    (2023) and loses more on the rest.
  - "Leader a day earlier too" (research/latelead's proposal) drops 38 / 39 / 128 trades averaging −3.70% / −2.15% /
    −4.19%. The leaders it keeps are about break-even on the live lists and lose with the delisted coins.
- **Shipped trades by the stop's distance** (average per trade, trades):
  - 0–8%: +3.90% (288) / +2.83% (576) / +2.69% (677). 8–12%: +2.08% (543) / +2.05% (934) / +1.61% (1422). 12–16%:
    +1.06% (445) / +1.28% (657) / +0.12% (1278). 16–20%: +1.40% (264) / +3.05% (344) / +1.00% (831). 20–25%: +3.41%
    (163) / +3.25% (166) / −1.83% (576).
  - 25–30%: −6.18% (66) / +3.86% (67) / +0.59% (269). The alert coins lose in both halves (−4.12%, −8.00%) and the
    103-coin list wins in both (+4.56%, +3.17%): undecided.
  - Over 30%: −2.77% (43) / −4.13% (24) / −5.27% (184). Negative on all three sets and in 5 of the 6 halves.
  - The 12 worst alert-list trades (−41.8% to −25.7%) all had a stop over 25% away, after +48% or more in 3 days. 7 of
    them came with BTC over its 50-day MA, so the rescue is not the only way in.
- **Skipping the buy when the stop would be more than K under the entry** (trades dropped, their average; bootstrap
  odds of being no worse than shipped):
  - 30%: 44 / 24 / 184 trades averaging −3.32% / −4.13% / −5.27%; 72% / 87% / 98%. Worst trade −30% / −25% / −29%.
  - 25%: 112 / 91 / 458 trades averaging −4.72% / +1.75% / −1.91%; 94% / 26% / 93%. Worst trade −25% / −25% / −25%.
  - 20%: 274 / 259 / 1034 trades averaging +0.03% / +2.75% / −1.76%; 58% / 5% / 99%. Worst trade −20% / −20% / −20%.
  - 15%: 633 / 739 / 2139 trades averaging +1.00% / +2.88% / −0.33%; 18% / 0% / 74%. Worst trade −15% / −15% / −15%.
  - 30% costs nothing on any set. 25% is right on the alert coins and with the delisted coins, and drops mildly
    profitable trades on the 103-coin list. 20% and 15% drop good trades on the 103-coin list.
- **Keeping the trade does not do the same.**
  - The stop clamped to 20% under the entry: average trade +1.72% → +1.74% / +2.22% → +2.20% / +0.62% → +0.70%; trades
    losing over 20%: 50 → 65 / 15 → 24 / 167 → 207. A coin moving 10% a candle touches a 20% stop easily.
  - A smaller buy (size = 15% ÷ the stop's distance of a slot, so a stop-out costs at most 15% of a slot), in slot
    units: +1.72% → +1.74% / +2.22% → +2.07% / +0.62% → +0.76%, worst −15%. With no rescue +1.83% / +2.13% / +0.86%,
    under the skip rule below on all three. It would also need sizes in the alerts and the book.
- **PROPOSED, then SHIPPED: (1) no leader rescue (`lbLeadPump` 0), (2) no entry when the stop would be more than 25%
  under the close (a new `lbMaxStop` 0.25: `lbStop` × ATR ÷ close).**
  - Together: average trade +1.72% → +2.16% / +2.22% → +2.29% / +0.62% → +0.95%; PF 1.36 → 1.51 / 1.59 → 1.64 / 1.12 →
    1.21; PF without the best 2% 0.96 → 1.09 / 1.17 → 1.21 / 0.80 → 0.88.
  - Trades losing over 20%: 50 → 17 / 15 → 7 / 167 → 58. Worst trade: −42% → −25% / −32% → −25% / −46% → −25%.
  - It drops 145 / 144 / 579 trades averaging −3.15% / +0.97% / −1.92% (no worse than shipped in 91% / 35% / 96% of
    draws). By half, the dropped trades: before 2022 −4.94% / +2.06% / +1.00%, from 2022 −1.85% / +0.22% / −4.53%.
  - The 5-slot pot (noisy, see research/latelead): ×11.55 → ×43.12 / ×39.02 → ×31.04 / ×0.02 → ×0.17, max drawdown
    −71% → −56% / −65% → −55% / −100% → −99%.
  - Alternatives. 30% in place of 25%: the sum of all trade results changes by +5% / +1% / +32% against +16% / −2% /
    +37% at 25%, worst trade about −30%. "Leader a day earlier" in place of no rescue: average trade +2.19% / +2.28% /
    +0.95%, the same within noise; of the 4 recent losers it skips 2.
  - Limits. Both ideas were written after looking at losing trades, INIT's first, with both halves in view. The stop
    limit is a risk rule: only the over-30% trades lose on every set. Trades with a stop over 25% away are 3–9% of all
    and fat-tailed. The rule still loses about 6 trades in 10, and the pot still draws down more than 50%.
  - Shipped as: this file's liqbrk block; detector.js (`lbLeadPump` 0, `lbMaxStop` in the entry test, the conditions
    list and `advice.next`); research/liqbrk_lab.js parity; `RULES.liqbrk` in signal-bot.js bumped; the gate texts in
    the bot, the radar and the holding cards.

## RESEARCH (Nov 2026): four stock strategies on US and Indian halal lists — daily context + a chart trigger (backtest only, NOT in the app)

User: "Want do it with Indian and US stocks, make 4 strategies for them make, context is very very important in stocks
so keep that in mind, just make strategies take 50 US and all Indian stocks from halalvest … compare what time frames
are working better etc, make it work, this is only backtesting". Backtest only: detector.js, the webapp and the bot
are unchanged. research/stocks/ (`build_universe.py`, `fetch.js`, `stock_data.js`, `stock_lab.js design | design-cost
| run`, `stock_report.js`) → RESULTS_stocks_2026-11.md, whose every comparison is checked against the run before it is
printed. Numbers below are US / India unless marked.
- **The lists, and why every return is too high.** India: the 97 stocks on the user's HalalVest page. US: 50 large
  names picked by hand from what Shariah-screened funds hold; their compliance is NOT verified. Both lists were chosen
  today, so they hold only winners: holding the whole list made +17.7% / +24.7% a year (S&P 500 +6.4%, Sensex +9.6%).
  Compare rows with each other and with holding the list, never with a real account.
- **Set-up.**
  - Yahoo prices, adjusted for splits and dividends. Daily: US from 2000, India from 2010 (Yahoo's Indian history
    before 2008 is full of mis-adjusted splits; anything before a one-day move over 45% is discarded). Hourly: only
    from December 2023 (730 days), so the three charts are compared from 2024-02-01. 15-minute data reaches 60 days:
    untestable. Hourly volume is unusable.
  - Costs a side: 0.05% US, 0.2% India (STT, charges, slippage). Signal at a close, fill at the next open; a stop
    fills at its level or at the open beyond it. Taxes not counted.
  - The book: 10 equal slots, the stronger stock first. Every test window starts fresh: nothing bought before its
    first day counts, and a rule already in a buy state buys at the first open (so Trend starts fully invested). The
    control: 20 random candles a trade, same stock, same years, same context met, same holding length ("random days").
  - Rules were chosen on US daily candles 2000–2013 only. US 2014–2026, all of India and every hourly result are
    tests.
- **Context, read once a day** (an hourly candle reads yesterday's): M the index over its 200-day average; T the stock
  over its own; R its 6-month return in the top half of the list; S its sector in the top half by 3-month return.
- **The four strategies** (triggers counted in candles of the chart):
  - Leaders (context M): at each month's end hold the top fifth by 12-month return skipping the latest month, each
    only if over its own 200-day average; a holding stays while in the top 30%; all cash when M fails at a month's
    end.
  - Trend (MR): 50-candle average over the 200 and the close over the 200; out when the 50 falls under the 200, or a
    stop 25% under the entry.
  - Breakout (MTR): first close over the 50-candle high on 1.5× volume (not on hourly); out on a close under the
    50-candle low, or a stop 3 × ATR.
  - Pullback (MT): 2-candle RSI under 10; out on the first close over the 5-candle average or after 10 candles, or a
    stop 5 × ATR.
- **Books on all history** (growth a year / worst fall; holding the list +17.7% / −45% and +24.7% / −39%; holding it
  only while the index is over its 200-day +11.0% / −23% and +20.9% / −33%):
  - Leaders monthly: +16.4% / −33% and +31.8% / −27%. US 2014–26 +19.0% / −29%; India halves +33.8% / −19% and +30.0%
    / −28%.
  - Trend: daily +15.2% / −51% and +28.8% / −34%; weekly +10.5% / −60% and +19.3% / −26%.
  - Breakout: daily +13.5% / −26% and +15.4% / −45%; weekly +12.2% / −47% and +18.7% / −35%.
  - Pullback: daily +8.5% / −18% and +1.1% / −35%; weekly +5.8% / −21% and +7.1% / −19%.
  - US Trend's −51% is the 2000 bubble: started on the first day of 2000 it holds that winter's strongest stocks and
    gives their gains back before the 50 crosses under the 200 (June 2000 to July 2002; the worst trade, PG −46%,
    opened far under its stop). The faster 20/100 pair fell −35% in the design years against −51%; the textbook pair
    was kept. An early version of the lab left out positions bought before a window and hid this fall; every window
    now starts fresh, and the rules were not re-chosen after that fix.
- **What each trigger adds over random days** (average trade − control, daily charts):
  - Pullback: +0.26% in the US (6.8 standard errors; design +0.34%, later years +0.19%). India +0.17%, but the trade
    itself keeps only +0.29% after costs and the book grows +1.1% a year.
  - Breakout: +0.27% in the US on a 128-day hold (0.2 standard errors: none; later years −0.94%). India +5.93% (2.0),
    in both halves (+6.23%, +4.66%).
  - Trend: +5.1% in the US (1.9), +27.4% in India (3.0).
  - So US large companies bounce after dips and their breakouts mean nothing; the Indian list trends, and its dips do
    not pay after costs.
- **Context.**
  - Leaders' market test: worst fall −53% → −33% (US), −35% → −27% (India). It cost growth in US 2014–26 (+19.0% with,
    +25.7% without).
  - Pullback with no context: +0.41% a trade in the US, −0.10% in India (book worst fall −78%). With M+T+R+S: +0.62%
    and +0.43%.
  - US Breakout book worst fall −54% → −26% with M+T+R at the same growth; in India context did not help it (+20.0% /
    −38% with none, +15.4% / −45% with). Trend barely changes (US +15.8% / −52% → +15.2% / −51%, India +31.6% / −37% →
    +28.8% / −34%): its trigger is already a trend test. The sector test raised the average trade everywhere but is
    thin (2–23 stocks a sector).
- **Timeframes.**
  - Hourly, since 2024-02-01 only: the biggest gain over random days was +0.47% a trade (US Trend, 0.7 standard
    errors: chance). Pullback lost −0.02% and −0.42% a trade after costs (India's book lost 53% a year); Breakout did
    worse than random days in both (−0.31%, −0.41%). Nothing argues for hourly charts; under three years of data.
  - Daily against weekly, all history (growth per unit of worst fall): US Trend daily (not in every sub-period),
    Breakout daily, Pullback daily; India Trend daily, Breakout weekly, Pullback weekly. Weekly Trend and Breakout
    trades last 1.7 to 4.5 years on average.
  - Leaders re-ranked weekly / monthly / quarterly: US +11.5% / −45%, +16.4% / −33%, +11.4% / −36%; India +31.6% /
    −28%, +31.8% / −27%, +30.1% / −34%. Monthly is best on all history in both; India's three are close.
- **Tried in the design step and not kept.**
  - A gap up of 1.5 × ATR on twice the volume (the footprint of good news): 0.24 signals a stock a year in large
    companies, +0.31% a trade over random days.
  - A deeper dip for a dear market: at India's costs (still on US 2000–2013) the US dip rule keeps +0.17% a trade and
    RSI under 5 keeps +0.35%. On India that version makes +0.46% a trade and the book +3.5% / −23%: better, still
    small. "Deepest dip first" for a free slot was no better than "stronger stock first".
  - The textbook rules were kept where a variant scored higher in the design years: Trend's 50/200 over 20/100, and
    Leaders' 12-months-skip-one ranking although 6 of its 10 variants scored higher. Picking the best cell of a table
    is how backtests fool people.
- **Limits.** Hindsight in both lists lifts every row, dip-buying most. The US list is unscreened. Hourly rests on
  under three years. The 10-slot book is path-dependent, so a few points a year between two rows mean little. One data
  source. The Trend stop and the deeper dip were added after the first full run was seen (chosen on design numbers
  alone), and the fresh-start fix came after the rules were frozen.
- **Verdict.** Leaders, re-ranked monthly, is the strongest of the four. In India it beat holding the list on growth
  and on worst fall (+31.8% / −27% against +24.7% / −39%). In the US it made a little less than holding the list for a
  smaller fall (+16.4% / −33% against +17.7% / −45%), about level per unit of fall with daily Breakout and with
  holding the list only in bull markets. Pullback on daily candles is the US's one trigger with a measured edge, and
  it is small. Daily Trend is a sound way to hold Indian stocks; in the US it fell −51% after 2000. Stay off hourly
  charts.

## RESEARCH (Nov 2026): the reclaim zone — buy the first return to the bottom of a reclaimed flush (NOT shipped)

User, with a 27-year chart: "sudden drop then close above last major high (strong high) then market reverses after a tap
back from unmitigated lower region … think according to liquidation trading logic … backtest on PAXG, BTC, ETH, SOL, STX
and 3 other coins on 3m, 15m, 1h, 4h, 1d". Research only: detector.js, the webapp and the bot are unchanged.
research/reclaim/: `data.js` (3m history of the 8 coins, built up to 15m/1h/4h/1d; `broad` and `fresh` lists),
`reclaim_lab.js` (`run` / `broad` / `fresh` / `show` / `report`), `diag_1h.js`, `regime_1h.js` → RESULTS_reclaim_2026-11.md.
- **The logic.**
  - The drop is a liquidation cascade through the range's stops.
  - The close above the strong high runs the breakdown shorts' stops, so the fall was liquidity, not news.
  - The untouched bottom of the drop is where the absorbers' unfilled bids rest, under every later long's stop.
- **The rules** (fixed before any result; chart candles and the chart's ATR, since the shape is drawn the same way on
  every timeframe):
  - Strong high: the highest of 50 candles.
  - Drop: ≥ 5 ATR within 12 candles, taking the 50-candle low.
  - Reclaim: a close above the high within 36 candles.
  - Zone: the bottom third, unmitigated.
  - Trade: a limit buy at the zone top on its first touch (valid 500 candles); stop 0.1 ATR under the low; target the
    post-reclaim high; out after 100 candles.
- **How it was tested.**
  - Coins: PAXG, BTC, ETH, SOL, STX plus XRP, BNB and ARB, all 3m history to 25 Nov 2026.
  - 19 one-step variants, chosen on the first half of each coin's history. Kept: a 6-candle drop, a 20-candle high, a
    36-candle reclaim, the bottom half as the zone, out after 300 candles, and revisits allowed.
  - Judged on the second halves.
  - Costs: 0.1% a side plus 0.05/0.15% slippage.
  - Control: each trade's exact order at 50 random times on the same chart.
- **On the 8 coins: no edge on any timeframe.** Second halves, avg trade after costs (the same order at random times):

  | | trades | avg trade | random times |
  |---|---|---|---|
  | 3m | 1,397 | −0.30% | −0.28% |
  | 15m | 351 | −0.28% | −0.29% |
  | 1h | 70 | −0.97% | −0.24% |
  | 4h | 19 | −2.85% | +0.55% |
  | 1d | 1 | – | – |

  - Before costs too: 3m −0.03% vs 0.00%, 15m −0.01% vs −0.02%.
  - On 3m the 0.2% of fees is half the median stop (0.39%).
  - Every variant loses on 3m in both halves.
- **Rare on high timeframes.** The shape fires about once per 20,000 candles on every timeframe. BTC's daily chart
  since 2017 has none; the 8 coins' 4h charts have 3.
- **Wider lists, 1h** (the 103-coin Compare list; 295 other Binance USDT coins never used for any choice).
  - The chosen rules beat random times on the 103 in both halves: +1.33% / +0.56% vs 0.00% / −0.33%.
  - On the fresh coins only in the first half: +1.26% / −0.37% vs +0.11% / −0.39%.
  - Fat-tailed: the median trade loses 2.4–3.2%, and about half the coins lose.
  - Fading: −0.2% / −0.9% a trade in 2025 / 2026 on the fresh coins.
- **An 8-ATR fall** stood out among the 103-coin neighbours (+3.96% / +5.21%, found after looking).
  - On the fresh coins: +3.24% / +0.99% (p 0.029, losing median), and −1.7% in 2026 (92 trades).
  - BTC over its 50-day average helped everywhere, but not enough to make 2026 positive on the fresh coins.
- **4h and 1d on the wider lists:** nothing holds in both halves on both lists.
- **Coin by coin** (`coins.js` → RESULTS_reclaim_coins_2026-11.md; the 103 coins on 15m, 1h, 4h and 1d).
  - 1h is the only timeframe ahead on average: +0.91% a trade (15m −0.07%, 4h −0.21%).
  - Best: BAT 1h +350% (25 trades, 48% winners), FET 1h +129% (13, 69%), DCR 1h +100% (12, 58%). Each rests on one
    or two big trades.
  - A coin's first half doesn't predict its second on 15m. On 1h the best 10 by first half stayed above average
    (+2.89% vs +0.75% a trade, p 0.01); the best 5 and the best 20 were not significant.
- **Why not shipped:** no edge on the coins the user named, before or after costs. The only edge was on 1h smaller
  coins from 2020 to 2024, and it lost in 2025–26 on coins never used to choose. The liquidation edge this repo has
  measured is at the flush itself (research/flush/), not at the late retest of its bottom. Don't re-test the zone tap
  without a new idea.

## The trading book — 5 slots, journal, Taken/Skipped (Oct 2026, user decision)

Execution rules on top of the strategies on the alert lists; they never change which trades a strategy takes, only which
ones you are told to take. Built for liqbrk (Oct 2026). **Since Nov 2026 (user request) Trend Follow, Turtle and BTC Cycle
can alert too, and every strategy shares the same 5 slots.** The slot study below is liqbrk's alone: no study has
mixed the strategies in one book, and Trend Follow and the Cycle hold for months, so a few of them can keep slots
busy (and liqbrk BUYs journal-only) for a long time.
- **5 equal slots** (each trade = 20% of the book's value at entry). The research cap above (5 open positions) cut max
  drawdown −51.8% → −39.6%; the v2 study's one-pot runs put 5 slots at about the same return as 10 with a deeper drop
  (2020→: v1 13.5× / −66% at 5 slots vs 7.5× / −50% at 10) — the user chose 5 for bigger positions, knowing that.
- **A slot is held** by a position you marked **Taken**, or by one the bot alerted that you have **not answered yet**
  (it can never over-allocate while you are away). **Skipped** frees it. Every slot frees at the strategy's own SELL.
- **When all 5 are held, a new signal is journaled only — no alert.** Competing signals in one run go to the higher
  relative volume first (the ranking used in every portfolio study).
- A position first seen already open (a coin added mid-trade) is alerted only if a slot is free AND price is still within
  1R of the entry; otherwise journal only.
- **Idle money stays as plain USDT** (user choice; no earn product, no BTC sleeve — BTC is weakest exactly when the system
  sits in cash, because signals need BTC above its 50-day MA).
- Taken = the signal's own price (one tap). The journal stores no money; the book's dollar values are computed in the
  browser from a capital figure that never leaves it.
- **Alert timeframes (Nov 2026, user request: weekly and 1h).**
  - Trend Follow and Turtle: 1h, 4h, 1d, 1w. Their lookbacks count days, so each timeframe reads the same trends at
    its own close. On STX, RAY, AR, INJ, CFX and PROM the 1h and 4h entries fell within hours of each other, and weekly
    ones up to a week after the daily ones (about one trade a year a coin).
  - BTC Cycle: 4h, 1d, 1w. Weekly reads the rules in weeks (5 days become 2 weekly closes). On BTC, ETH, TRX and RAY
    it caught the same big moves as 1d, with some entries and exits weeks later and 0–3 fewer trades. No 1h: it would
    repeat 4h.
  - liqbrk: no weekly. Its stop is 4×ATR of the chart, and on weekly candles that sits 21–192% under the price on 10
    alert coins. The 25% stop limit let through 1 trade since 2017; without the limit there were 0–2 a coin.
- **Monthly alerts (Nov 2026, user request).**
  - Trend Follow, Turtle and BTC Cycle take 1M. liqbrk can't trade it: its 149-candle MA is 12 years of months.
  - A monthly candle closes at 00:00 UTC on the 1st (05:30 IST), so a monthly alert comes up to a month after the
    daily one would.
  - Measured on 16 coins over all their history, the same period on every timeframe: from each coin's first full month
    to 2026-11-01. The 16 are 8 majors plus the coins on the Trend Follow, Turtle and Cycle alerts
    (`research/tfcmp/monthly.js`, Compare's own `pathStats`).

    | median coin | daily | weekly | monthly | monthly beats daily | closed trades a coin (d / w / m) |
    |---|---|---|---|---|---|
    | Trend Follow | +627% | +196% | +64% | 3 of 16 | 24 / 11 / 6 |
    | Turtle | +102% | +264% | +357% | 10 of 16 | 17 / 13 / 3 |
    | BTC Cycle | +586% | +515% | +232% | 2 of 16 | 9 / 6 / 3 |

    Median max drawdowns, daily / weekly / monthly: Trend Follow −72% / −70% / −76%, Turtle −63% / −75% / −72%,
    Cycle −61% / −59% / −55%. Monthly earns the least for Trend Follow and the Cycle.
  - Turtle on monthly candles is a looser system, and its lead rests on about 3 trades a coin.
    - Its 55-day high and 20-day low both become the 2-month high and low (2 candles is the least a lookback can be).
    - Its 2×ATR stop averages 14 months of ranges, which on a coin that fell hard is more than the price. 19 of its 70
      monthly trades had a stop at or under zero, which can never be hit, and 27 more had one over 50% under the entry.
  - A stop at or under zero happens on monthly candles only: none of the 1d or 1w trades of these three strategies had
    one. Such a trade has no stop in effect and no 1R:
    - the bot says "No stop in effect", shows the move in %, and stores no R;
    - a late OPEN TRADE note takes a slot only at or under the system's entry;
    - the page says the Turtle sells on its 2-month low.
  - The bot reads a monthly watch on the calendar:
    - a candle closes on the 1st of the next month;
    - the next candle, 28–31 days on, is one step, not a gap (the stale test allows 31 days there, 7 elsewhere);
    - a watch needs 24 closed months.

    Without these the bot skipped every monthly watch (it wanted 300 candles). With only that fixed, it sent a fresh
    BUY as an OPEN TRADE note, re-baselined the coin every month and never sent the SELL.

## `gold` — long-term gold: the clean-trend system (Nov 2026, user request; SHIPPED)

User brief: one long-term strategy for gold, "not something all retail knows", that "works historically"; build five,
test all five, ship the best. Lab `research/gold/gold_lab.js`, full report `research/gold/RESULTS_gold_2026-11.md`.
Built for **PAXGUSDT** (Pax Gold, one token = one troy ounce, on Binance since 2020-08-28).

**The rule (shipped as `strategy: 'gold'`, params `goldMonths` 9, `goldER` 0.3).**
- Every calendar month (UTC) gets the AVERAGE of its daily closes. A month counts once it has ended (a later month
  has started); the month still running never decides, and a first month the data joins midway is dropped.
- Efficiency ratio (Kaufman) over the last 9 months: ER = |A[m] − A[m−9]| ÷ Σ|A[k] − A[k−1]|, the share of all the
  months' movement that actually went somewhere. A straight rise scores near 1, the same rise through big swings
  near 0.
- **In gold** when the 9-month change is up AND ER ≥ 0.30. **Out** when the 9-month change turns down OR ER < 0.15
  (half the entry bar: hysteresis, so a trend is not dropped on one choppy month).
- Decided at each month's end, filled at that month's last daily close. 4h, 1d and 1w use the same monthly series, so
  4h shows the trades 1d shows (1w approximates the averages from weekly closes).
- **No stop.** The monthly exit is the risk control. A trade's `stop` field holds the **exit line** instead (the
  average 9 months back, which the month's average must stay above), so R multiples and the chart line have a level.
- Price only: no BTC, no dollar, no other feed.

**Data and method.** Gold: World Bank monthly average price (github.com/datasets/gold-prices, public domain),
1968-2026, then PAXG monthly averages for months not yet published. Dollar: EUR/USD monthly average, the Deutsche Mark
÷ 1.95583 before 1999. Parameters chosen on **1975-2000 only**, judged on **2001-2026**. Monthly AVERAGES smooth the
path, which flatters trend-following (averaging a random walk gives its changes a +0.25 autocorrelation, Working
1960), so a decision at the end of month i earns the average-to-average return of month i+2, which starts after it:
about half a month slower than real life, never looking ahead. Fees 0.1%/side, idle money earns 0% (T-bills paid 5-15%
in 1975-2000, so this is harsh on anything that sits out). Drawdowns are on monthly averages and understate the daily
truth.

**The five candidates** (plus two retail baselines everyone knows: the 10-month average and 12-month momentum):
- G1 Seasonal tide: hold Aug-Feb (India's wedding season and Diwali, then Lunar New Year; Baur 2013's autumn effect).
- G2 52-week-high anchor (George & Hwang 2004): hold while within b of the 12-month high.
- G3 Dollar tide: hold while EUR/USD is above its n-month average (the dollar weakening).
- G4 Secular breakout: buy a new L-month high, sell d below the peak since entry.
- G5 Clean trend: the efficiency-ratio rule above.

| (MAR = CAGR ÷ max DD) | 1975-2000 CAGR / DD / MAR | 2001-2026 CAGR / DD / MAR | 1975-2026 CAGR / DD / MAR | Money 1975-2026 |
|---|---|---|---|---|
| Buy & hold | +1.5% / −62% / 0.02 | +11.1% / −39% / 0.28 | +6.2% / −62% / 0.10 | ×22.3 |
| 10-month average *(retail)* | +5.3% / −24% / 0.22 | +9.3% / −29% / 0.32 | +7.3% / −29% / 0.25 | ×38.1 |
| 12-month momentum *(retail)* | +3.2% / −42% / 0.08 | +9.6% / −22% / 0.43 | +6.3% / −44% / 0.14 | ×24.0 |
| G1 Seasonal (Sep-Jan) | +3.5% / −25% / 0.14 | +5.7% / −30% / 0.19 | +4.6% / −30% / 0.15 | ×10.1 |
| G2 Anchor (12m, 5%) | +3.3% / −39% / 0.09 | +10.8% / −25% / 0.43 | +7.0% / −39% / 0.18 | ×33.3 |
| G3 Dollar (12m) | +6.2% / −26% / 0.24 | +3.9% / −33% / 0.12 | +5.1% / −33% / 0.15 | ×12.9 |
| G4 Breakout (6m, −10%) | +4.4% / −38% / 0.12 | +9.2% / −38% / 0.24 | +6.8% / −38% / 0.18 | ×29.7 |
| **G5 Clean trend (9m, 0.30)** | **+5.4% / −24% / 0.23** | **+8.8% / −22% / 0.40** | **+7.1% / −24% / 0.30** | **×34.5** |

**Why G5.** It is the only rule near the top in BOTH halves: 2nd of 8 in 1975-2000 and 3rd in 2001-2026, where the
retail rules swap places (the 10-month average is 3rd then 4th; 12-month momentum 7th then joint 1st). Whole period: the
best MAR (0.30), the smallest drawdown (−24% vs −62% holding), +55% more money than holding, 22 trades in 51 years,
in gold 46% of the time, win rate 55%, PF 11.3. Beats holding's MAR in **5 of 6 decades** (both retail rules: 3).
Its grid is a plateau: 80% of its 20 settings beat holding's 2001-2026 MAR and 75% beat the 10-month average's (median
0.36). Under the lag assumption it stays the best or tied-best: MAR 0.26 / 0.30 / 0.20 at lags 1 / 2 / 3 (10-month
average 0.24 / 0.25 / 0.20; 12-month momentum 0.21 / 0.14 / 0.15). Against 2,000 random in/out paths at its own
switching pace it beats 100% on both CAGR and MAR (the trend rules all land at 96-100%: gold trends, and timing on it
carries information).

**What it is NOT.** It does not beat 12-month momentum on 2001-2026 alone (0.40 vs 0.43), and it makes less money
than holding in long bull markets (2001-2026: ×8.7 vs ×15.1). Its value is sidestepping gold's long bears (1980-2001:
−62% on monthly averages, about −70% close to close; 2011-15: −45%), not beating gold in a bull.

**Real daily prices, PAXGUSDT 2020-08-28 → 2026-11-02** (monthly averages of PAXG's daily closes, decided at each
month's last daily close, marked to market daily): holding ×2.00 (+11.9%/yr, −30% daily DD); G5 ×1.40 (+5.6%/yr,
−30%). **No G5 setting beat holding here** (0 of 20, best ×1.86), nor did either retail rule (10-month ×1.71,
momentum ×1.69). G2's settings did better in this window (6 of 18 beat holding; its chosen one ×1.77). Two reasons,
both about this window: holding started near the Aug 2020 top, so it sat through the 2020-23 range while every rule
paid for false starts in it; and after the steep 2024-26 run a 9-month rule exits late. PAXG fell 30% from its
28 Jan 2026 close (5,541) to 31 Oct (3,899); G5 sold on 31 Jul at 4,048, 27% below the high. Choosing G5 anyway is a
choice of 51 years over 6: G2's good window comes from a setting whose neighbours fail over the long history. G5's PAXG trades (seeded with World Bank
averages before PAXG listed): Aug 2020 → Mar 2021 −13%, Mar → Jul 2022 −9%, Apr → Oct 2023 −2%, Nov 2023 → Jan 2024
0%, **Mar 2024 → Jul 2026 +82%**; out since 31 Jul 2026. In the app, PAXG alone needs 10 complete months first, so its
first decision is at the end of June 2021.

**XAUUSD, spot gold, on the chart (Nov 2026, user request).** PAXG only goes back to 2020, so the chart also offers
`XAUUSD`, and picking the Gold strategy opens it (1d, all history).
- Data: Dukascopy's public historical datafeed (a Swiss bank; BID prices), from 2 January 2003.
  `scripts/xauusd-data.py` (Python standard library) reads Dukascopy's own daily candles for finished years (one file
  a year), hourly files for this year's finished months, and minute files for the running month (its hour file only
  appears when the month ends). A day's minute file appears after the day ends, so the file reaches yesterday.
  Gold's Sunday-evening session is folded into Monday, so a week has five candles.
- Checked before shipping: Dukascopy's daily candles are UTC days (Feb 2024 matches UTC days built from its hourly
  candles to the cent). The file's monthly averages match the World Bank's within 0.08% (median of 285 months,
  2003-2026; worst 0.97%, Dec 2008). Its daily closes match PAXG's within 0.35% (median of 1,603 days), and each of
  the six days since PAXG listed (Aug 2020) that moved more than 5% shows the same move in PAXG (30 Jan 2026: −10.0%
  vs −10.1%).
- `.github/workflows/xauusd.yml` re-reads the last two months six times a day, merges, and commits
  `data/xauusd_1d.csv`. The page reads it from the same site, because a page can't read Dukascopy's feed (no CORS).
- The page builds weekly (Monday) and monthly candles from the days. There is no intraday gold: 15m to 12h say so.
- Today's candle follows the live price from gold-api.com (keyless, readable by a page). If the file is more than
  two trading days behind (one missing day is allowed, for a holiday), the live price is not applied and the status
  line says so.
- Probed and refused from GitHub's runners: Stooq, LBMA and Dukascopy's widget API (403), Yahoo (429), Binance
  futures (451, US block). Twelve Data, OANDA and Polygon need a key.
- On 1w and 1M charts the engine is handed the daily closes (`params.goldDaily`), so the trades are the 1d trades.
- A first month counts when the data starts on its 1st. Gold has no weekend candles and 1 January is a holiday, so
  on a weekday-only series the first month also counts when at most one weekday is missing before the first candle.
  The XAUUSD file starts on Thu 2 Jan 2003. Coins trade daily, and for them the rule is unchanged.

**The gold system on XAUUSD's daily candles, 2003-01-02 → 2026-11-02** (`node research/gold/gold_lab.js xau`: the
engine on the file, all-in, 0.1% a side, marked to market daily): ×5.56 (+7.5%/yr), worst fall −31%, in gold 55% of
days, 12 trades (7 won). Holding: ×11.42 (+10.8%/yr), worst fall −45%. Return per unit of drawdown is a tie (0.24
both). These 24 years are mostly a gold bull, with one long bear (2011-15), which the system sat out from 30 Apr 2012
to 29 Apr 2016. Its worst fall ran from the August 2020 high to 5 Oct 2023: the 2021 exit came 17.5% below that
high, a 2022 trade lost 9%, and the low came inside the 2023 trade, which then closed flat. The 2026 top cost it 28%
inside one trade: in from 28 Mar 2024 at 2,233, it rode the 28 Jan 2026 record close (5,512) down to 3,986 on 16 Jul,
and sold on 31 Jul at 4,043 (still +81% on the trade). The trades on 1w and 1M charts are the same 12.

**Rejected, with reasons.** G1 seasonal: under holding in both halves (MAR 0.14 / 0.19); the demand calendar is real
but too weak to time. G3 dollar: the best rule of 1975-2000 (0.24) and the worst of 2001-2026 (0.12); gold and the
dollar decoupled (2022-26 gold rose with a strong dollar), and no setting survived (0 of 6 beat holding out of
sample). G2 anchor: its chosen setting tied the best out of sample, but it is an isolated good cell (12m 7.5% and
10% drawdown −42% to −43%); median 0.28. G4 breakout: weak in 1975-2000 at every setting (0.01-0.12); the wide stops
that look fine after 2001 are just holding.

### RESEARCH (Nov 2026, user request): gold accumulation in tranches, stop from the average (`research/goldacc/`; NOT shipped)

The ask: one long-term gold accumulation strategy with a safe stop tied to the average entry, compared with the
Compare tab's rows on PAXG at the user's settings (4h, 1d, 1w and 1M, all history from Aug 2020).

**How it was chosen.**
- The data: spot gold (XAUUSD daily) 2003-2019 only.
- The candidates: four families of tranche buying, 468 settings in all:
  - buy the dips of an uptrend (the dip ladder);
  - add on strength (Turtle pyramiding);
  - buy deep pullbacks to the 200-day MA;
  - add every few weeks above the 10-month MA.
- The rule, fixed before any later data was run: the best median return per drawdown of a setting and its one-step
  neighbours, among settings that kept two-thirds of holding's yearly growth.
- Lookbacks count calendar days, because gold trades on weekdays and PAXG every day.
- Stats are Compare's own `pathStats`.

**The winner: the dip ladder.**
- Uptrend: the close is above the 200-day MA, and that MA is higher than 20 days ago.
- Each dip, a close under the 50-day MA, buys one tranche of 25%, up to 4.
- Stop: 8% under the average entry. After a close 10% above the average, the stop rises to the average.
- Out: a close 3% under the 200-day MA.

**Results.**
- 2003-2019: +197% (+6.6%/yr) at a −26% worst fall, against +338% at −45% holding (return per drawdown 0.26 vs 0.20).
  - 2003-11: +174% vs +352%.
  - 2012-19: +8% vs −4%, at −11% vs −41%.
- 2020 to Nov 2026, never seen: +131% at −20%, against +133% at −36% holding (0.64 vs 0.36). The same money for about
  half the fall.
- PAXG, the user's Compare settings:

  | | 4h | 1d | 1w | 1M |
  |---|---|---|---|---|
  | Dip ladder | +100% / −26% | +121% / −20% | +92% / −20% | +58% / −26% |
  | Best Compare row by money | Turtle +82% / −17% | Turtle +84% / −15% | BTC Cycle +93% / −14% | BTC Cycle +123% / −7% (1 trade) |
  | Holding PAXG | +82% / −37% | +82% / −36% | +82% / −34% | +83% / −33% |

  On 4h and 1d it made the most of anything, at a deeper fall than Turtle. On 1w and 1M it is behind; the shipped
  `gold` rule made +58% to +62% on every timeframe.

**What does the work.**
- The uptrend filter, the dip entry and the break-even stop.
- Not the tranches. Everything on the first dip made more on spot gold, +240% (2003-19) and +147% (2020-26), at the
  same falls, and a little less on PAXG daily (+115% vs +121%).
- Without the 8% stop and the break-even stop: +189% / +117% / +107%.
- The 8% stop fired once in 2020-26, on gold's 9 Aug 2021 flash crash. It filled 3.4% under the close the trend exit
  sold at that day, which cost 0.8% of the account. Compare's statistics count the close for both.
- The break-even stop turned the 2022 and 2023 campaigns (−4.5%, −2.5% without it) into exits at cost.
- Only 3-6 campaigns per PAXG timeframe.

## `cycle` — the BTC halving playbook (July 2026; rebuilt Oct 2026; rewritten Dec 2026)

### Dec 2026 — rewritten: hold the value program, no bear-rally trend buys, a deeper stop, the halving clock (SHIPPED, user request)

The user: *"this BTC cycle still has a lot of nuances and I think there is a mistake in the strategy … rewrite, backtest on
different timeframes for BTC, ETH, SOL and BNB, at most 5 versions, push it when the results are impeccable"*. Full
study: `research/cycle2/RESULTS_cycle2_2026-12.md` (generated by `report.js`, every comparison checked against the run).
`research/cycle2/lab.js parity` checks the engine against the lab trade for trade: the Oct 2026 rules, the same rules on
the fixed RSI, and the shipped rules, on long and Binance-only histories, 1d / 1w / 1M, plus 4h against 1d (76/76).

**What was wrong.**
1. **The value program was sold at its first 40-week break.** BTC's 2026 program (average 67,809) was handed to the trend
   exit at the 40-week reclaim and sold on 17 Nov 2026 at 64,947, under the 200-week MA. A program that buys value to hold
   into the next bull treats that break as noise.
2. **Trend buys in the bear rallies after a top.** BTC 2014–26: five 40-week breakouts after a cycle top (May 2014, Apr
   2018, Feb 2020, Jun and Jul 2021), none of them a new bull: −1%, −15%, −9%, −14%, +0%.
3. **A floor under the deep tranche, the stop just under it.** Zone B ended at 0.72 × the 200-week MA, the stop sat at
   0.65 ×. BTC's 2022 bottom closed at 0.66 ×; on 3 Dec 2026 BTC closed at 0.77 ×. The user's screenshot had BTC at 49,653,
   0.7% above the floor (49,284), with the stop 10% under the price (44,493).
4. **The SELL ZONE stopped firing.** The 200-day multiple at each top fell 5.7 → 3.7 → 2.0 / 1.5 → 1.2 (2013 → 2025), so
   1.85 × never came in 2024–25 and the 124,659 top was sold at the 40-week break, at 92,215.
5. **The weekly RSI moved with the window** (an engine bug, Oct 2026 rules included, found while testing the bot). It was
   sampled every 7th candle from the first one read, so a window starting a day later read other weeks. Replaying the
   bot's 3,000-day window day by day over 400 days, the open position changed its entry date without a trade 100 times
   on BTC and 94 on BNB (0 on ETH and SOL); on BTC 4h, 180 times in 120 days × 6 start phases. Every one would have been a
   false SELL plus a new entry. The live bot escaped it only because its BTC Cycle position was open for three days.

**The rules now** (switches in `detector.js` DEFAULTS; all five false replays the Oct 2026 engine exactly):
- `cycleRsiCal` — the buy zone's weekly RSI is sampled on calendar weeks (Monday 00:00 UTC, each week's last candle; on
  weekly / monthly series every 2nd week / month counted from 1970). Every window now reads the same position (windows
  of 1,600 days to all history agree on all four coins; the day-by-day replay shows 0 changes).
- `cycleHold` — a value program is held through bear rallies. The 40-week reclaim still deploys the reserve, but the trend
  exit (and BTC's bear signal on alts) applies only once BTC closes above its all-time high from before the program, or
  the half has been sold. Until then only the stop or a Pi-cycle top ends it. Mode `HOLD`, `plan.holdUntil`.
- `cycleWait` — after a cycle top (a Pi-cycle top, a close in BTC's SELL ZONE, or the exit of a position during which
  BTC made a new high) no trend entry until BTC's value zone shows again or 12 months pass (`advice.cycle.top`, and
  `advice.next.blocked` `top` for the radar).
- `cycleDeep` — no floor under zone B; the program stop is 0.5 × the 200-week MA (was 0.65 ×), or −50% without one (was
  −28%).
- `cycleClock` (BTC only) — from 16 to 20 months after a halving (the last three tops: 17.2, 17.9, 17.5 months), half is
  sold on the first close 15% under that window's highest close, above the entry and outside accumulation. `HALVINGS`
  in detector.js; the 2028 date (15 Apr) is an estimate to correct when it happens. `advice.cycle.clock`.

**Versions** (each adds one rule): V0g = the Oct 2026 engine as shipped; V0 = the same on the calendar RSI; V1 hold; V2
+ wait; V3 + deep; V4 + `follow` (alts trade on BTC's own program days); V5 + clock. **Shipped: V5 on BTC, V3 on every
other coin.** V4 was rejected: ETH 1d ×66.9 → ×18.5, and SOL ends at ×0.51 because after a stop-out an alt has no way
back in until BTC's next program.

| long history, money / max DD | Oct 2026 (V0g) | shipped | holding |
|---|---|---|---|
| BTC 1d (from May 2014) | ×664 / −53% | **×860 / −40%** | ×118 / −83% |
| BTC 1w | ×322 / −47% | **×484 / −46%** | ×92 / −83% |
| BTC 1M | ×82 / −52% | **×183 / −46%** | ×83 / −75% |
| ETH 1d (from Feb 2016) | ×46 / −51% | **×67 / −47%** | ×259 / −94% |
| ETH 1w | ×25 / −58% | **×50 / −58%** | ×248 / −94% |
| ETH 1M | ×2.15 / −84% | **×8.95 / −67%** | ×142 / −91% |
| BNB 1d (from Jan 2018) | ×21 / −58% | **×26 / −43%** | ×46 / −76% |
| BNB 1w | ×8.94 / −50% | **×8.55 / −35%** | ×62 / −72% |
| BNB 1M | ×18.5 / −37% | ×18.5 / −37% | ×50 / −66% |
| SOL 1d (from Feb 2021) | ×4.07 / −72% | **×1.39 / −64%** | ×5.21 / −96% |
| SOL 1w | ×3.94 / −76% | ×1.15 / −62% | ×4.98 / −96% |
| SOL 1M | ×2.83 / −74% | ×1.17 / −59% | ×3.55 / −95% |

From Aug 2017 (Binance's candles) the order is the same (BTC 1d ×21.4 → ×27.5, ETH 1d ×8.44 → ×12.3). On Binance's
4h candles alone, which the app and the bot read: BTC ×25.2 / −54% → ×27.5 / −42%, ETH ×8.81 / −56% → ×14.7 / −41%, BNB
×20.6 / −59% → ×27.6 / −43%, SOL ×4.59 / −75% → ×1.39 / −65%. 4h trades on the same days as 1d.

**Where each rule earns.** On BTC, `cycleWait` does the work (the five trend buys above are gone: V1 ×541 → V2 ×819,
drawdown −53% → −42%) and the clock adds the 2025 half at 101,497 instead of 92,215 (×860). `cycleHold` changes nothing
in BTC's past (every earlier program had made a new high or sold its half before its first 40-week break); today it
holds the 2026 program at −22% that the old rules sold at −4% (V0 ×664 → V1 ×541), and its evidence is the alts (V1 on 1d: ETH ×47.5 → ×53.8, BNB ×22.1
→ ×24.6, SOL ×4.07 → ×5.27). `cycleDeep` lifts ETH (×51.8 → ×66.9 on 1d).

**Where it is worse: SOL.** Its 2021 run came after BTC's April 2021 Pi-cycle top. The old rules bought it on 27 Jul 2021
at 28.10 (half at 53.53, the rest at 136.45 in Jan 2022); `cycleWait` blocks that buy. BTC went on to a higher top in
Nov 2021, the one double-top cycle; the same rule kept BTC out of its own two buys that summer (−13.5%, +0.1%). An alt
whose bull comes late in the cycle loses that run. It stays a BTC playbook that alts can borrow, not an alt picker.

**Caveats.** Three full BTC cycles; the wait rule rests on five BTC trades, the clock on three tops and one firing. A
stop-out costs about half a program (BTC's open one: average 67,809, stop 31,164); no stop was hit on BTC since 2014,
old or new, but on alts the stop is what ends a failed program and it is now further away (BNB's open program: −64%).
Before 17 Aug 2017 the data are CoinMetrics daily closes (no highs or lows). The pot is all-in per program; the book
sizes an alert at one slot.

**Today (3 Dec 2026 close).** BTC: HOLD since 4 Mar 2026, average 67,809, stop 31,164, held until BTC closes above
124,659. ETH: a new program from 3 Dec, 80% at 1,614, stop 1,279 (the old floor kept it out). BNB: HOLD since 4 Mar,
average 680. SOL: a new program from 3 Dec, 80% at 68.76.

**App and bot.** The Advisor names the HOLD mode and its line (`plan.holdUntil`), the halving clock (window, line), and a
top's block; zone B is drawn down to the stop. The radar treats a `top` block like the Pi-cycle cooldown. The bot's
`RULES.cycle` is `cycle-2026-12-hold-wait-deep-clock`, with a `LEGACY` entry replaying the Oct 2026 rules (no position
was open under them at the switch). A rules change that makes a coin long is announced as OPEN TRADE "(rules updated)"
through the book's slot rules. A position whose journal id already belongs to a closed entry (BTC's 4 Mar program, sold
under the old rules on 17 Nov) is filed under that id + `|2`, kept in state as `jid`, so the closed record is never
overwritten. Messages say the 0.5 × stop, the hold line and the clock.

### Oct 2026 — a fill bug was faking the results; rebuilt and SHIPPED (user request; superseded in Dec 2026 where the block above says so: the 0.72 floor, the 0.65 × stop, the trend exit right after the reclaim, and the weekly RSI's sampling)

Full study: `research/cycle/RESULTS_cycle_2026-10.md` (lab `research/cycle/cycle_lab.js` reproduces the old
engine trade-for-trade on 12 coins × 1d/4h before changing anything; report `cycle_report.js`).

**The bug.** A zone entry set its stop at 0.65 × the 200-week MA. On an alt already far below its 200-week
MA (ADA at 0.3×), that stop sat ABOVE the price; the next candle's low was "under the stop", so the position
closed AT the stop, a price above the whole candle. That booked +10% to +110% that never happened, and the
strategy then re-entered and repeated it. ADA 4h, all history: 60 trades, 49 of them impossible, $1,000 → $724M. On 209 coins the old
engine's median result was +7.5 million %. Also wrong: the stop was checked after a same-day tranche buy (the
low comes first), a gap through the stop filled at the stop, and on 4h "5 days under the 40w" was counted as
30 consecutive 4h closes, so one close back above reset it. In March 2020, BTC 1d exited at −9% while BTC 4h rode
the crash for −49%.

**The rules now** (each step had to help more coins than it hurt, cut drawdown more often than add to it,
and hold in both halves of every coin's window; 209 coins, 1d, full history, 51 delisted):
1. **A daily system on every chart.** Sub-daily candles are aggregated to UTC days; the playbook runs on
   those and the trades are drawn on the chart's own bars. 4h and 1d now give identical trade dates (12/12).
2. **Possible fills only.** The stop is checked on the day's low before any tranche buy. A day that opens
   through it fills at the open. A zone entry (and tranche 2) needs price ≥ 0.72 × 200w, the documented
   floor of zone B, so the stop is always under the price. Net better on 47 coins, worse on 16.
3. **Alts follow BTC's cycle** (BTC daily series in `params.btcD`; `'self'` on BTC itself, where it is a
   no-op). A zone entry needs BTC in its own buy zone (score ≥ 2) or above its 40-week MA. A trend entry needs
   BTC above its 40-week MA. A trend position also exits when BTC has closed 5 days under 0.97 × its 40-week
   MA. Without a BTC series the gate is OPEN and the result says so (`advice.cycle.btc.missing`). Net better
   125 / worse 28, drawdown better 93 / worse 9.
4. **Sell half in the SELL ZONE** (`cycleScale` 1.85): at the first close ≥ 1.85 × the 200-day MA, the lower
   edge of the red zone the chart has always drawn, and only at or above the entry price. The rest rides
   Pi-Cycle / the 40-week exit. Drawdown better on **188 of 209 coins, worse on 1**; net better 157 / worse 43.
   The cost: it caps the longest runs (BTC 2020–21: half at $22.8k, rest at the $59.9k Pi-Cycle top).

| 209 coins, 1d | median net | median max DD | profitable | beat B&H |
|---|---|---|---|---|
| old engine (fake fills) | +7,510,276% | −77% | 188 | 193 |
| fills fixed, rules unchanged | −48% | −83% | 63 | 167 |
| **shipped (all four)** | **−7%** | **−67%** | **99** | **187** |

Per coin, shipped (1d, full history, vs buy & hold over the same window): BTC +3053% (B&H +609%) DD −53% ·
ETH +1089% (+181%) −48% · BNB +2451% (+5584%) −58% · XRP +337% (+192%) −64% · ADA +974% (+194%) −56% ·
DOGE +1254% (+3222%) −68% · SOL +571% (+680%) −62% · LINK +106% (+371%) −84% · LTC −69% (−28%) −89%.

**Rejected** (vs fills-fixed): entering below the floor with a −28% stop (73/117), a hard trend exit at
0.9 × 40w (107/96), no re-entry after a stop until the 40w reclaim (63/95), 20-week exit after Mayer ≥ 2
(81/103), a 40% trailing exit (73/133 vs BTC-led), alts trend-only with no accumulation (86/105), selling the
half at 2.4× instead of 1.85× (same direction, half the benefit).

**App and bot.** The app fetches BTC's daily history once (`btcDailyFor`) for the Chart and Compare tabs.
The signal bot does the same for `cycle` alerts, acts on finished UTC days only (the bot never alerts on a
candle that can still change, and here that candle is the day), and versions its rules per strategy, so this
rebuild re-baselines cycle alerts without touching liqbrk ones.

**What it still is:** a long-only cycle system with a −67% median drawdown (buy & hold −98%). On the median
alt it still loses (−7%), just far less than holding (−85%). It is a BTC playbook that alts can borrow, not an
alt picker.

### July 2026 — the original design (superseded where the block above says so)

BTC-specific full-cycle machine built from the signals that repeated at every cycle turn
in-data (2015→2026; 2013 supported by documented history only — no keyless source reaches it):

- **Bottom signals (all four fired at every cycle low, incl. Feb–Jun 2026):** price at the
  200-week MA (×1.1), Mayer multiple < 0.8, weekly RSI < 35, and SMC sweep-reclaim of a major
  low (fired 3 days before the exact FTX bottom).
- **Top signals diminish each cycle:** Pi-Cycle (111d MA × 2 > 350d MA) sold 2017-12-17 and
  2021-04-12 to the day but did NOT fire at the Oct 2025 top; Mayer > 2.4 and weekly RSI > 84
  fire too early mid-bull. So the sell side is Pi-Cycle when it fires, else a persistent
  (5-day, `cyclePersist`) 40-week MA break.
- **Deployment ladder (July 2026):** every real bottom PIERCES the 200w MA (2020 −30%,
  2022 −31%, 2026 −8%), so accumulation is a staged program: **40% at zone A** (200w→×1.1),
  **40% on a zone-B recovery day** (zone B = 0.72–1.0×200w), **20% reserve on the 40-week
  reclaim** — and the **bullish-completion clause**: any unfilled tranche deploys at that
  reclaim, so the program is never left behind. Entry = equal-dollar (harmonic) weighted
  average of fills; **SL 0.65×200w** for all tranches — under the deepest pierce on record
  (the 2022 program survived the $15.5k FTX wick by 3% by design); TP display = the euphoria
  zone (1.85×200d). The Advisor panel prints the live ladder with exact prices and the
  deployed fraction; every trade row carries Buy @ / SL / Exit-TP prices.
- **Machine:** CASH → ACCUM (zone entries, zone-based stop) → TREND (price > 40w MA) → exit
  on Pi or persistent 40w break; post-Pi cooldown until price < 40w MA. Full-run 2015→2026
  all-in with fees: 10 positions, the 2015 $262→Pi-2017 $18,860 and 2022 avg-$22.2k→$92.2k
  holds carry it; maxDD 56%.
- Chart draws the live zones: green buy band A, faint deep band B, red euphoria band
  (1.85–2.4 × 200d MA), blue dashed 40w line. Zone prices at the right edge are TODAY'S
  actionable levels and drift with the MAs.

**Removed from the app (July 2026, user decision — history in git):** `composite` and
`meanrev`. The universe strategy set is now `cycle` / `tsmom` / `donch`.

## The flagship: `composite` — vol-targeted ensemble (tuned July 2026)

Blends the three trend signals (close > SMA200, 90d return > 0, close > 55d-channel mid):
**invests after the score holds ≥2 for `persist`=3 straight days** (whipsaw filter), **exits
when the score drops to `compExit`=0 or on the `chandMult`=2.5×ATR chandelier trail** from the
highest close since entry (plus the initial 2×ATR hard stop), and sizes each hold by
**volatility targeting** — exposure = `volTarget` 30% annualized / realized 30d vol, capped
at 1. Signal blending + persistence + vol targeting + trailed exits are the defining
techniques of institutional CTA books.

Validation (all-in, **0.1% fees per side**, tuned on BTC/ETH/BNB/SOL/LINK, then run on
XRP/DOGE/ADA unseen): BTC 23% CAGR/dd33/WR38 · ETH 20/30/39 · SOL 27/36/35 · DOGE 19/38/46 ·
ADA 33/39/37 · BNB 21/58/35 · XRP 11/52/25 ✗ · LINK 7/52/32 ✗. Six of eight pass
(CAGR ≥ 15%, dd ≤ 60%, WR ≥ 30%); buy & hold drawdowns on the same coins are 80–96%. The two
failures (XRP, LINK) are the weakest structural trenders — no timing system fixed them
without overfitting, and we don't overfit.

**Liquidity gate** (`liqTargets` / UI "Trade on it"): entries also require the estimated
liquidation fuel resting above price (±25% band) to outweigh the fuel below. Helps BTC
(+1277→+1348%), hurts ETH — ships as an option, default is context-display only.

**Equity model (UI):** `Invest %` of current equity per hold × the strategy's vol-sizing
`frac`, compounded, marked to market daily inside holds. Invest 100% = genuine all-in.

## Investment mode: the three quant strategies (`strategy` param / UI dropdown)

The tool is a long-only spot **investment backtester** on daily bars. The dropdown ships the
three systems the big systematic firms actually run (no SMC rules involved — the structure
drawing stays as chart context only). All-in compounding vs buy & hold, full listed history
(≈6–8y, BTC/ETH/BNB/SOL):

| strategy | rule | BTC | ETH | BNB | SOL |
|---|---|---|---|---|---|
| `tsmom` **Trend Follow (CTA)** | long while close > SMA200 AND 90d return > 0, flat otherwise | **+2152%** dd48% | **+1084%** dd71% | +2979% dd80% | +1066% dd72% |
| `meanrev` **Dip Buyer** | in uptrend (close > SMA200), buy z-score ≤ −2.5 panic vs SMA20, sell the bounce at the mean (stop 3×ATR, 10d timeout) | +24% dd24% | +52% dd20% | +17% dd35% | +32% dd23% |
| `donch` **Turtle Breakout** | buy a close above the 55d high, exit on a close below the 20d low (stop 2×ATR) | +552% dd46% | **+1269%** dd52% | +3272% dd57% | +1039% dd57% |
| — buy & hold | | +609% dd77% | +181% dd90% | +4283% dd76% | +2249% dd96% |

Read it honestly: **trend following and turtle breakout beat or match buy & hold with roughly
half the drawdown** (tsmom 3.5×'s BTC, donch 7×'s ETH); mean reversion is the small-but-steady
leg — positive on all four coins with the shallowest drawdowns, sized for many assets at once.
No strategy beats BNB's one-way grind — nothing times a market that never dips.

The SMC strategies (`regime` / `fvg` / `momo` / `scalp`) remain available as params for
experiments; earlier benchmarks (intraday + weekly-context) are in git history. Tested and
REJECTED: turtle-soup sweep fades (PF < 1 everywhere) and order-block taps (22% WR).

---

## 0. Inputs / outputs / parameters

- Input: candles ascending in time `{ time, open, high, low, close }` (UNIX seconds).
- Output of `detectAll`: `{ trades[], legs[], events[], summary, extPivots, intPivots, fvgs, unmitigated, htfBias, trend, strong, ssIdx, ssPrice, majorLowIdx }`.

| param | default | meaning |
|---|---|---|
| `strategy` | `fvg` | `regime` / `fvg` / `momo` (see table above; `scalp` = intraday variant) |
| `longOnly` | false | spot/investment mode — never short (the UI always sets true) |
| `regimeExit` | `daily` | trend-hold exit: `daily` = base-TF CHoCH too (best DD control) / `weekly` = HTF flip only |
| `htfExtMult` | 0 | structure sensitivity of the HTF context walk (0 = same as `extMult`; `regime` auto-uses 2.0) |
| `momoBosOnly` | false | momentum: take only continuation breaks (skip CHoCH reversals) |
| `eqTol` | 0.5 | equal highs/lows merge tolerance, ×ATR (unraided near-equal pivots pool together) |
| `atrLen` | 14 | ATR length (noise scale) |
| `extMult` | 4.0 | external/major pivot threshold, ×ATR — defines the structure (`scalp` forces 3.0 unless user-tuned) |
| `intMult` | 1.5 | internal pivot threshold (display dots only) |
| `fvgMult` | 0.5 | "major" FVG = gap height ≥ `fvgMult × ATR` |
| `fibLevel` | 0.5 | depth of the limit order inside the displacement FVG (0.5 = consequent encroachment) |
| `minRR` | 1.5 | minimum reward:risk — trades that can't pay this are skipped |
| `poiHorizon` | 200 | bars a resting order stays valid after confirmation |
| `discount` | 1.0 | entry must sit in this sweep-side fraction of the leg (1 = off; `minRR` already gates quality) |
| `htfMult` | 1 | higher-timeframe confluence (1 = off; the trailing HTF trend lags too much to help — sweep-tested) |
| `reqSweep` | true | the manipulation is mandatory: the Strong point must have swept a liquidity pool |
| `useLiq` | true | compute Coinglass-style estimated liquidation clusters (chart context) |
| `liqSweep` | false | liq bands may validate the manipulation — benched worse (51.6% vs 66.7% WR), off |
| `liqTargets` | false | liq bands may serve as targets — benched worse (60.6% WR), off |

## 1. Structure: one evolving trend walked from the first major low

External pivots come from an ATR-zigzag (`extMult × ATR` reversal filter).

- **BULLISH:** track a **Strong Low**. A candle **close** above the last external high =
  **BOS↑** → the Strong Low trails up to the most recent external low. A close below the
  Strong Low = **CHoCH↓** → the SuperSaiyyan high becomes the **Strong High**, flip bearish.
- **BEARISH:** mirror. Close below the last external low = **BOS↓** (Strong High trails
  down); close above the Strong High = **CHoCH↑** → flip bullish.
- The **SuperSaiyyan (SS)** extreme is the running high (bull) / low (bear) of the current leg.
- Wick-only breaks never count; every break needs a **close** through the level.

## 2. Liquidity pools (the fuel)

Stops rest just beyond swing pivots. Every external high spawns a **BSL** pool (buy-side
liquidity above it), every external low an **SSL** pool. Near-equal pivots (within 0.5×ATR)
merge into one stronger pool. A pool is **swept** at the first later wick through it.

**Estimated liquidation clusters (Coinglass-style, context only).** Leveraged entries pile in
at swing points; a long opened at `P` with leverage `L` is force-closed at `≈ P×(1−1/L)`.
From every internal pivot we project 25×/50×/100× liquidation levels (pivot highs → long-liq
bands below price, SSL-type; pivot lows → short-liq bands above, BSL-type), merge bands within
0.25×ATR, weight by the volume that entered at the source pivots, and keep the heavy half.
They are drawn as heat bands and returned in `pools` (flag `liq: true`), but they do **not**
drive entries or targets by default: benchmarks showed the synthetic bands dilute the clean
swing-pool sweep signal (WR 66.7% → 51.6% when trusted for sweeps). `liqSweep` / `liqTargets`
exist to re-test that choice as data changes.

## 3. The trade playbook: manipulation → displacement FVG → confirmation → tap

Big players sweep resting liquidity to fill size, leave with displacement, and their unfilled
orders sit in the imbalance that leg leaves behind. So:

1. **MANIPULATION** — the Strong point must have **swept a pool** (SSL below for longs, BSL
   above for shorts) within `poiHorizon` bars before it. No sweep ⇒ no trade (`reqSweep`).
2. **DISPLACEMENT** — the leg away from the sweep must leave at least one **major FVG**
   (gap ≥ `fvgMult×ATR`), still **fresh** (never traded into) as-of the confirmation.
3. **CONFIRMATION** — the leg **closes** through structure: BOS (continuation) or CHoCH
   (reversal). Only now is an order armed — never before the break.
4. **THE ORDER** — a limit rests `fibLevel` deep inside the FVG. Of all fresh major FVGs of
   the leg, take the **shallowest one that still pays ≥ `minRR`** — the zone price retraces
   into most often, i.e. the highest fill-rate that clears the quality bar.
5. **TAP** — the first candle whose wick reaches the entry fills it. **First tap only**: if
   the tap arrives while a position is open, the zone is mitigated and the order dies. Orders
   also expire after `poiHorizon` bars and are cancelled by any structure flip (CHoCH).
6. **STOP** — beyond the sweep wick: `min(strong, sweptPool) − 0.1×ATR` for longs (mirror for
   shorts). The manipulated pool's far side is where the idea is wrong.
7. **TARGET** — the **nearest unswept opposite pool** (BSL for longs / SSL for shorts) that
   still pays ≥ `minRR`: the closest magnet gives the highest hit-rate with positive
   expectancy. No such pool ⇒ major-FVG fallback (`pickTarget`); still under `minRR` ⇒ skip.
8. **OUTCOME** — forward simulation, stop checked before target on the same candle
   (conservative). `win / loss / open`.

## 4. Rejection rules

- No structure break (close through the level) → nothing is ever armed.
- `reqSweep` and no pool swept into the Strong point → no trade (no manipulation, no edge).
- No fresh major FVG in the displacement leg → no trade (no big-player footprint to join).
- No target paying ≥ `minRR` from the entry → no trade (bad math beats good stories).
- Tap while busy / after expiry / after a flip → order cancelled, zone burned.

## 5. Other definitions

- **FVG (3-candle):** bullish at `i` when `high[i-1] < low[i+1]`; filled once later price
  trades back into the gap. **Fresh** = unfilled as-of a given candle.
- **Unmitigated candle (display only):** price impulsively left its range and never returned
  (even by wick) — demand if left above, supply if left below.
- **HTF bias (off by default):** aggregate candles ×`htfMult`, run this same engine, expand
  the trend back per base candle using only the last *closed* HTF bar (no lookahead).

### Oct 2026 — trade floor lowered and made per-timeframe (user decision)

The ✓ verdict's minimum closed trades went from a flat **30** to **12 on 1h and below, 20 above 1h**
(`minTrades()` in `index.html`). Reason: `liqbrk` is regime-gated, and a 10,000-bar 1h window is
only ~14 months. If most of that window was a bear market, a low trade count means the system
correctly stayed out — penalising that rewards systems that overtrade.

**What it costs, recorded so nobody rediscovers it:** at a ~35% win rate, 12 trades leaves the win
rate with roughly ±14 points of sampling noise (binomial SE ≈ √(0.35·0.65/12) ≈ 0.14); at 20 it is
≈ ±11. On thin rows the trade count no longer protects anything, so the verdict rests on the
other gates — PF ≥ 1.3, beats buy & hold, DD ≤ 60%, and especially **≥ 70% of sliding windows
profitable**, which is the one check that a single lucky trade cannot pass. Treat a ✓ with 12–20
trades as "promising", not "proven", and expect more ✓ rows than before, especially on Top 100
lists where some will pass by chance alone.
