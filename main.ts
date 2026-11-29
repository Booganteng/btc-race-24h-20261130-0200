// Ninety-minute momentum bot for the BTC 24h race.
//
// Idea, from measuring the dev window first: on 1-minute bars cbBTC is mostly
// noise (1-minute return stdev ~7 bps) while the money sits in multi-hour
// directional moves (the dev day's tradable swings are ~1% over several hours),
// and every round trip costs ~26 bps in fee + slippage + price impact. So this
// bot trades rarely and only on a strong multi-hour signal: it buys the whole
// cash pile when the close has risen at least 0.60% over the last 90 minutes,
// and sells the whole position when the close has fallen at least 0.60% below
// where it was 90 minutes ago. No take-profit, no stop-loss, no trailing stop:
// on the dev window every one of those cut the winning ride short, and the
// reversal exit alone is what got out near the top before the day's last-hour
// crash. Long only, one position, full size, at most a couple of trades a day.
//
// Everything is exact integer (BigInt) arithmetic on the bar closes, so two
// runs on the same bars produce the same action log byte for byte: no clock,
// no environment, no randomness. Fills land at the next bar's open, one bar
// after the decision, so the signal is read off closes the bot has already
// been sent and nothing peeks at the future.
//
// Dev-window result (kit grade-local, --driver process): net PnL +$21.95 on
// 2 trades (buy bar 826 @ $58,987, sell bar 1330 @ $60,329), max drawdown
// 0.9%. Every house baseline loses on the same window (best: hold-cash $0,
// buy-and-hold -$2.77, momentum -$3.26, adx-momentum -$22.29,
// rsi-bollinger -$48.08, ema-cross -$86.30).
//
// Parameter sweep (same grade-local, each variant committed before grading,
// because grade-local grades the commit, not the working tree): 50 bps /
// 90 min ties exactly (+$21.95, same entry/exit bars); 80 bps / 90 min drops
// to +$8.19 with 1.9% drawdown (late entry, late exit); 60 min lookback
// drops to +$6.06 on 4 trades (whipsawed, win rate 0.5); 120 min lookback
// drops to +$15.66. So 60 bps / 90 min is kept: best of the tested grid and
// the only setting besides 50 bps that rides the whole move.

import { runBars, type BarsState, type Batch } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
/** Lookback in bars (1-minute bars, so ~90 minutes). */
const LOOKBACK = 90;
/** Entry: close at least this many bps above the close LOOKBACK bars ago. */
const ENTRY_BPS = 60;
/** Exit: close at least this many bps below the close LOOKBACK bars ago. */
const EXIT_BPS = 60;
/** Slippage cap on every order, 1% past the close it was decided on. */
const MAX_SLIPPAGE_BPS = 100;

/** The symbol's closes, oldest first, at most LOOKBACK + 1 of them. */
const closes: bigint[] = [];

/** True when the close has moved at least `bps` up over the lookback. */
function upBy(bps: number): boolean {
  const c = closes[closes.length - 1]!;
  const ref = closes[0]!;
  return c * 10000n >= ref * (10000n + BigInt(bps));
}

/** True when the close has moved at least `bps` down over the lookback. */
function downBy(bps: number): boolean {
  const c = closes[closes.length - 1]!;
  const ref = closes[0]!;
  return c * 10000n <= ref * (10000n - BigInt(bps));
}

await runBars({
  onBatch(state: BarsState, batch: Batch) {
    const bar = batch.bars.find((b) => b.symbol === SYMBOL);
    if (bar === undefined) return [];
    closes.push(BigInt(bar.c));
    if (closes.length > LOOKBACK + 1) closes.shift();
    // Warm-up batches cannot be traded on, and fewer than LOOKBACK + 1
    // closes give no signal yet.
    if (state.warmingUp || closes.length <= LOOKBACK) return [];

    const held = state.positions.get(SYMBOL);
    if (held === undefined) {
      if (!upBy(ENTRY_BPS)) return [];
      const cash = state.cash;
      if (cash < BigInt(state.hello.fees.min_notional_quote_units)) return [];
      return [{ side: 'buy', symbol: SYMBOL, notional_quote_units: cash, max_slippage_bps: MAX_SLIPPAGE_BPS }];
    }
    if (!downBy(EXIT_BPS)) return [];
    return [{ side: 'sell', symbol: SYMBOL, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS }];
  },
});
