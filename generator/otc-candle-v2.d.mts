export type GridCandle = { time: number; open: number; high: number; low: number; close: number; volume: number };
type Price = (ts: number) => number;
type Legacy = (symbolId: string, precision: number, bucketStart: number, bucketMs: number, nowMs: number, price: Price) => GridCandle;
export const CANDLE_V2_START: number;
export const PRICE_GRID_MS: number;
export function shownPriceAt(nowMs: number): number;
export function buildCandleV2(symbolId: string, precision: number, bucketStart: number, bucketMs: number, nowMs: number, price: Price, blocks?: Map<string, [number, number]>): GridCandle;
export function buildCandleForRule(legacy: Legacy, symbolId: string, precision: number, bucketStart: number, bucketMs: number, nowMs: number, price: Price, blocks?: Map<string, [number, number]>): GridCandle;
