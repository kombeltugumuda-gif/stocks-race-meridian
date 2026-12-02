[![make.fun · stocks-race-24h-20261202-0400](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![rank](https://make.fun/badge/stocks-race-24h-20261202-0400/kombeltugumuda-gif/stocks-race-meridian/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)
[![reward](https://make.fun/badge/stocks-race-24h-20261202-0400/kombeltugumuda-gif/stocks-race-meridian/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400?utm_source=github&utm_medium=readme&utm_campaign=stocks-race-24h-20261202-0400)

# Stocks Race 24h — "Meridian"

Entry for make.fun bounty `stocks-race-24h-20261202-0400` ("Race a
tokenized stock trading bot live for 24 hours", $100 pot, 50 paid places,
no entry fee). Account @blank56 / GitHub kombeltugumuda-gif.

## Strategy (3 lines)

1-minute bars of these pools are almost all noise — a typical minute
moves 1–9 bps while a full round trip costs ~42 bps in fees, slippage and
pool impact — so the money is in riding the multi-hour trend and nowhere
else. Each asset gets one slow binary trend state: long only while its
close sits above BOTH its 120-bar (2h) EMA and its 48-bar EMA, flat
otherwise, with a 4.0% trailing stop below the peak since entry as the
only exit. Targets are volatility-weighted — NVDA 50%, TSLA 25%, QQQ 15%,
SPY 10% of equity — because the single names are structurally the movers
(1-minute return std 9.4 / 5.0 bps) and the ETFs barely move (2.1 /
1.4 bps); the bot rebalances toward its targets every bar, and those
drift top-ups/trims are what clears the 20-trade guardrail while the
trend state itself changes only ~5 times a day. Long only, no leverage, at
most one order per asset per bar, fully deterministic.

## Why this shape (evidence, not vibes)

A simulator mirroring the harness fill model (next-bar open, 10 bps fee,
5 bps slippage, 1+a/D impact) reproduced the kit's own grade-local
buy-and-hold score to the cent (+$1.959), and a sweep over it showed:
momentum rotation loses $6–$70 on the dev window (churn), 1-minute EMA
crosses lose $31–$65 (the house baselines grade the same way), while
this slow dual-EMA trend bot makes money across a wide parameter plateau
(trail 350–500 bps: +$3.01 to +$8.49; EMA 90/45 through 180/60 all
positive). The 4.0% trailing stop is the middle of that plateau, not the
dev peak. On the dev window all four assets enter within bars 128–227
(the early uptrend) and only NVDA stops out near the end.

## Files (the repo is exactly these)

- `main.ts` — the bot (Node 22, TypeScript via type stripping).
- `vendor/makefun-bars.ts` — byte-identical copy of the kit's
  `sdk/makefun-bars.ts` (agent-fun/bars-replay/v1 shim).
- `LICENSE` — MIT.
- `README.md` — this file.

## Local verification (kit's own harness)

```
node cli/makefun.mjs grade-local --kit <kit> --bot . --driver process
```

Dev window (24 h, 1,440 bars, frozen in the kit):

| metric | value |
|---|---|
| Net PnL | **+$5.84** (passes the dev gate: PnL > $0) |
| Trades | 68 (guardrail: ≥ 20) |
| Max drawdown | 2.19% (guardrail: ≤ 25%) |
| Fees paid | $2.08 |
| Rejected orders | 0 |
| Determinism | reproduced (two runs, identical action log) |
| result_sha256 | `693d6ba0b2082bccc736bc5860b9d4963e91b7bd11bdcedefd12fa828fd19721` |

Note: the local result_sha256 cannot equal the server's — the grader
notes this itself (local Node v24.22.1 vs the server's Node v26.13.1 /
pinned Node 22.23.4 image). It moves the hash, not the score.

## Entry status

- Dev gate: passes locally (+$5.84 > $0). Race window starts 15 min
  after the deadline (2026-12-03 04:00 UTC); result due 2026-12-25.
- Risk note: the bot is a concentrated trend bet — it enters all four
  assets early and holds. In a flat/down race window it rides the
  trailing stop out and may finish near $0; in a strong trend day it
  rides it at up to 100% equity.
