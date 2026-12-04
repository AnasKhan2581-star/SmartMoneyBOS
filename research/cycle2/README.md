# BTC Cycle, rewritten: hold the value program, no bear-rally trend buys, a deeper stop, the halving clock (Dec 2026)

**Shipped** (user request: "rewrite it, backtest BTC, ETH, SOL and BNB on different timeframes, at most 5 versions, push it
when the results are impeccable"). The rules are in `detector.js` `runCycle` and [ALGORITHM.md](../../ALGORITHM.md)
(`cycle`, the Dec 2026 block); the numbers in [RESULTS_cycle2_2026-12.md](RESULTS_cycle2_2026-12.md).

**What changed**
- **Hold the value program** (`cycleHold`): a program bought in BTC's value zone is no longer sold at its first 40-week
  break. The 40-week exit waits until BTC closes above its all-time high from before the program, or the half is sold.
  The Oct 2026 rules sold BTC's 2026 program (average 67,809) at 64,947 on 17 Nov 2026.
- **No trend buys after a top** (`cycleWait`) until BTC's value zone shows again or 12 months pass. On BTC 2014–26 this
  removes five losing or flat bear-rally buys.
- **A deeper stop** (`cycleDeep`): no floor under the deep tranche, stop at 0.5 × the 200-week MA (was 0.65 ×).
- **The halving clock** (`cycleClock`, BTC only): 16 to 20 months after a halving, half is sold on a close 15% under that
  window's high. The SELL ZONE (1.85 × the 200-day MA) never came in 2024–25.
- **The weekly RSI is read on calendar weeks** (`cycleRsiCal`). It was sampled every 7th candle from the first one read,
  so the bot's sliding 3,000-day window flipped BTC's open position between two entry dates once a week (100 times in
  400 days). A bug in the Oct 2026 engine as well; fixed for both.

**Results** (money multiple, long history; Oct 2026 rules → shipped; holding):
- BTC 1d ×664 → **×860** (drawdown −53% → −40%), holding ×118; better on 1w and 1M too.
- ETH 1d ×46 → **×67** (−51% → −47%); better on 1w and 1M.
- BNB 1d ×21 → **×26** (−58% → −43%); 1w a little less money at a much smaller drawdown; 1M unchanged.
- **SOL is worse**: ×4.07 → ×1.39. Its 2021 run came after BTC's April 2021 top, and the wait rule blocks it.
- 4h trades on the same days as 1d (the cycle is a daily system).

## Files

| File | What it does |
|---|---|
| `data.js` | Binance 4h/1d/1w/1M candles for BTC, ETH, SOL and BNB, plus CoinMetrics daily closes before Binance (`long()`). `NODE_USE_ENV_PROXY=1 node research/cycle2/data.js fetch` → `research/cache/cycle2`. |
| `anatomy.js` | BTC's tops and bottoms: the 200-day multiple at each top, months after the halving, the deepest closes under the 200-week MA. |
| `replay.js` | Today's engine on the long histories, every trade printed (`node research/cycle2/replay.js eth 1d`). |
| `lab.js` | `runCycle` copied with switches, the five versions and the pot. `parity` checks it against `detector.js` trade for trade (76 checks); `run [coin] [tf] trades`; `table`. |
| `report.js` | Writes `RESULTS_cycle2_2026-12.md`. Every comparison it prints is checked against the run, and it replays the bot's sliding window day by day (`slide`). |

The Oct 2026 lab (`research/cycle/cycle_lab.js parity-final`) still matches the engine with the five switches off.
