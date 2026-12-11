// Public OTC candle rule v2 (display only; prices, entries, expiries and payouts are unchanged).
// From CANDLE_V2_START every candle's close and its High/Low come from one
// fixed 250 ms grid of the public price formula, so the High/Low of a candle
// equals the highest/lowest price the chart ever showed for it, while forming,
// after it closes, after a refresh and in public verification alike.
// Candles that started earlier keep the original rule (generator buildCandle).

/** First candle start (UTC) that uses rule v2: 2026-12-12 00:00:00 UTC. */
export const CANDLE_V2_START = Date.UTC(2026, 11, 12, 0, 0, 0);
/** Every shown OTC price lies on this grid. */
export const PRICE_GRID_MS = 250;
const BLOCK_MS = 60_000;

function hashString(input) {
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash += (hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24);
  }
  return hash >>> 0;
}
const round = (value, precision) => Number(value.toFixed(precision));

/** The grid instant whose price is shown at `nowMs`. */
export function shownPriceAt(nowMs) {
  return Math.floor(nowMs / PRICE_GRID_MS) * PRICE_GRID_MS;
}

/**
 * Raw extremes of price at every grid point in [from, to] (both on the grid).
 * `blocks` (optional Map) memoises whole one-minute blocks; it never changes results.
 */
function gridExtremes(from, to, price, blocks, blockKey) {
  let high = -Infinity;
  let low = Infinity;
  let t = from;
  while (t <= to) {
    if (blocks && t % BLOCK_MS === 0 && t + BLOCK_MS - PRICE_GRID_MS <= to) {
      const key = `${blockKey}:${t}`;
      let block = blocks.get(key);
      if (!block) {
        let h = -Infinity, l = Infinity;
        for (let s = t; s < t + BLOCK_MS; s += PRICE_GRID_MS) { const p = price(s); if (p > h) h = p; if (p < l) l = p; }
        block = [h, l];
        if (blocks.size >= 60_000) blocks.delete(blocks.keys().next().value);
        blocks.set(key, block);
      }
      if (block[0] > high) high = block[0];
      if (block[1] < low) low = block[1];
      t += BLOCK_MS;
      continue;
    }
    const p = price(t);
    if (p > high) high = p;
    if (p < low) low = p;
    t += PRICE_GRID_MS;
  }
  return [high, low];
}

/**
 * Candle under rule v2. Forming: close = price at the latest grid point not after now.
 * Complete: close = price at the last grid point inside the bucket.
 * High/Low = extremes of every grid price from the open up to that close.
 */
export function buildCandleV2(symbolId, precision, bucketStart, bucketMs, nowMs, price, blocks) {
  const lastInside = bucketStart + bucketMs - PRICE_GRID_MS;
  const closeAt = Math.max(bucketStart, Math.min(lastInside, shownPriceAt(nowMs)));
  const open = price(bucketStart);
  const close = price(closeAt);
  const [high, low] = gridExtremes(bucketStart, closeAt, price, blocks, symbolId);
  return {
    time: bucketStart,
    open: round(open, precision),
    high: round(Math.max(high, open, close), precision),
    low: round(Math.min(low, open, close), precision),
    close: round(close, precision),
    volume: (hashString(`${symbolId}:${bucketStart}`) % 400) + 80,
  };
}

/** Picks the rule a candle was made with: v2 from CANDLE_V2_START, otherwise `legacy`. */
export function buildCandleForRule(legacy, symbolId, precision, bucketStart, bucketMs, nowMs, price, blocks) {
  return bucketStart >= CANDLE_V2_START
    ? buildCandleV2(symbolId, precision, bucketStart, bucketMs, nowMs, price, blocks)
    : legacy(symbolId, precision, bucketStart, bucketMs, nowMs, price);
}
