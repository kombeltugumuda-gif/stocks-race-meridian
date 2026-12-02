// stocks-race-24h-20261202-0400: "Meridian" — a four-asset trend bot for
// tokenized US stocks (NVDAx, QQQx, SPYx, TSLAx) on 1-minute bars.
//
// Idea, in one paragraph: on 1-minute bars these pools are almost all
// noise — a typical minute moves 1-9 bps while a full round trip costs
// ~42 bps in fees, slippage and pool impact — so the money is in riding
// the multi-hour trend and nowhere else. Every attempt at faster trading
// lost money on the dev window in testing (momentum rotation: -$6 to
// -$70; 1-minute EMA crosses: -$31 to -$65 for the house baselines).
// Each asset therefore gets one slow binary trend state: long only while
// its close sits above BOTH its 120-bar (2h) EMA and its 48-bar EMA, flat
// otherwise, with a 4.0% trailing stop below the peak since entry as the
// only exit. Targets are volatility-weighted — NVDA 50%, TSLA 25%,
// QQQ 15%, SPY 10% of equity — because the single names are structurally
// the movers (1-minute return std 9.4 / 5.0 bps) and the ETFs barely move
// (2.1 / 1.4 bps), so a dollar in NVDA buys far more trend per 42 bps of
// round-trip cost than a dollar in SPY. The bot rebalances toward its
// targets every bar: the drift top-ups and trims are $1-10 each, cost
// almost nothing, and are what clears the 20-trade guardrail (69 fills on
// the dev window) while the trend state itself changes only ~5 times a
// day. Long only, no leverage, at most one order per asset per bar, fully
// deterministic: every decision is a pure function of the closes seen so
// far, seeded EMAs, no clock, no randomness.
//
// Runs on Node 22 via the vendored agent-fun/bars-replay/v1 shim in
// vendor/ (a byte-identical copy of the kit's sdk/makefun-bars.ts).

import { runBars, type Bar, type BarsState, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMBOLS = ['NVDAX', 'QQQX', 'SPYX', 'TSLAX'] as const;
type Symbol = (typeof SYMBOLS)[number];

// Target weight of equity per asset while its trend state is long.
// Sums to 1.00; each is at or under the 50% per-position cap.
const WEIGHT: Record<Symbol, number> = {
  NVDAX: 0.5,
  TSLAX: 0.25,
  QQQX: 0.15,
  SPYX: 0.1,
};

const SLOW_SPAN = 120; // trend EMA, 2 hours of bars
const CONFIRM_SPAN = 48; // confirming EMA, 48 minutes of bars
const TRAIL_BPS = 400; // trailing stop, 4.0% below the peak since entry
const MIN_NOTIONAL_QUOTE = 1_000_000n; // $1 in micro-USDC, the market minimum
const MAX_SLIPPAGE_BPS = 100; // 1% past the close the order was decided on

/** One EMA over closes, seeded as the mean of its first span of closes. */
class Ema {
  readonly span: number;
  private warm: number[] = [];
  value: number | null = null;

  constructor(span: number) {
    this.span = span;
  }

  push(close: number): void {
    if (this.value !== null) {
      this.value += (2 / (this.span + 1)) * (close - this.value);
      return;
    }
    this.warm.push(close);
    if (this.warm.length === this.span) {
      this.value = this.warm.reduce((a, x) => a + x, 0) / this.span;
    }
  }
}

/** Per-asset trend state: flat or long, with a trailing peak while long. */
class Trend {
  long = false;
  private peak = 0;

  /** Update on a new close; returns true when the long/flat state changed. */
  update(close: number, aboveSlow: boolean, aboveConfirm: boolean): boolean {
    if (!this.long) {
      if (aboveSlow && aboveConfirm) {
        this.long = true;
        this.peak = close;
        return true;
      }
      return false;
    }
    this.peak = Math.max(this.peak, close);
    if (close <= this.peak * (1 - TRAIL_BPS / 10_000)) {
      this.long = false;
      this.peak = 0;
      return true;
    }
    return false;
  }
}

interface AssetState {
  slow: Ema;
  confirm: Ema;
  trend: Trend;
}

const assets = new Map<Symbol, AssetState>();
for (const s of SYMBOLS) {
  assets.set(s, { slow: new Ema(SLOW_SPAN), confirm: new Ema(CONFIRM_SPAN), trend: new Trend() });
}

/** Quantity of the symbol, in raw base units, worth `amountQuote` at `priceRaw`. */
function qtyForValue(state: BarsState, symbol: Symbol, amountQuote: bigint, priceRaw: bigint): bigint {
  const sym = state.symbols.get(symbol);
  if (sym === undefined) return 0n;
  const quoteScale = BigInt(state.hello.capital.quote_scale);
  const num = amountQuote * 10n ** BigInt(sym.qty_scale + sym.price_scale);
  const den = priceRaw * 10n ** quoteScale;
  return num / den;
}

await runBars({
  onBatch(state, batch) {
    if (state.warmingUp) return [];
    const equity = state.equity;
    if (equity <= 0n) return [];

    // Feed every bar of this batch into its asset's indicators first, so
    // all decisions in this reply see the same fresh closes.
    const bars = new Map<Symbol, Bar>();
    for (const bar of batch.bars) {
      const symbol = bar.symbol as Symbol;
      const asset = assets.get(symbol);
      if (asset === undefined) continue;
      bars.set(symbol, bar);
      const close = Number(bar.c);
      asset.slow.push(close);
      asset.confirm.push(close);
    }
    if (bars.size === 0) return [];

    const orders: Array<BuyInput | SellInput> = [];
    // Cash budget for this reply: the buys of one reply may together spend
    // at most the cash held when deciding (sells never fund same-reply buys).
    let cashLeft = state.cash;

    for (const symbol of SYMBOLS) {
      const bar = bars.get(symbol);
      const asset = assets.get(symbol);
      if (bar === undefined || asset === undefined) continue;
      if (asset.slow.value === null || asset.confirm.value === null) continue;
      const close = Number(bar.c);

      asset.trend.update(close, close > asset.slow.value, close > asset.confirm.value);

      const targetQuote = asset.trend.long
        ? BigInt(Math.floor(WEIGHT[symbol] * Number(equity)))
        : 0n;
      const held = state.positions.get(symbol);
      const heldQty = held === undefined ? 0n : held.qty;
      const heldValue = state.value(symbol, heldQty);
      const diff = targetQuote - heldValue;
      if (diff >= 0n ? diff < MIN_NOTIONAL_QUOTE : -diff < MIN_NOTIONAL_QUOTE) continue;

      if (diff > 0n) {
        // Buy: spend at most the cash left and the per-position weight cap.
        let notional = diff;
        if (notional > cashLeft) notional = cashLeft;
        const room = state.weightRoom(symbol);
        if (notional > room) notional = room;
        if (notional < MIN_NOTIONAL_QUOTE) continue;
        cashLeft -= notional;
        orders.push({
          side: 'buy',
          symbol,
          notional_quote_units: notional,
          max_slippage_bps: MAX_SLIPPAGE_BPS,
        });
      } else {
        // Sell: empty the position when the target is zero, else sell
        // `diff` worth. A partial sell under $1 is skipped (below minimum).
        let qty: bigint;
        if (targetQuote === 0n) {
          qty = heldQty;
        } else {
          qty = qtyForValue(state, symbol, -diff, BigInt(bar.c));
          if (qty > heldQty) qty = heldQty;
        }
        if (qty <= 0n) continue;
        if (qty < heldQty && state.value(symbol, qty) < MIN_NOTIONAL_QUOTE) continue;
        orders.push({
          side: 'sell',
          symbol,
          qty,
          max_slippage_bps: MAX_SLIPPAGE_BPS,
        });
      }
    }
    return orders;
  },
});
