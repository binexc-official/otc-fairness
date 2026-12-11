#!/usr/bin/env node
/*
 * binexc OTC fairness — independent mixed-version verification (Node.js 18+).
 * Uses only published generators, commitments, reveals and engine activations.
 *
 *   node verify/verify.mjs 2026-11-24
 *   node verify/verify.mjs 2026-11-24 EURUSD_OTC 1m 2026-11-24T10:15:00Z
 *   node verify/verify.mjs 2026-11-24 EURUSD_OTC price 2026-11-24T10:15:03.250Z
 */
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { buildCandle, commitmentOf, createDayTape as createV4DayTape, dateToMs, msToDate, roundPrice, DAY_MS } from '../generator/otc-v4-generator.mjs';
import { createDayTape as createV5DayTape } from '../generator/otc-v5-generator.mjs';
import { buildCandleForRule } from '../generator/otc-candle-v2.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RAW = 'https://raw.githubusercontent.com/binexc-official/otc-fairness/main/';
const SITE = 'https://binexc.com';
const TIMEFRAMES = { '1m': 60, '2m': 120, '5m': 300, '10m': 600, '15m': 900, '30m': 1800, '1h': 3600, '2h': 7200, '4h': 14400 };

async function load(rel) {
  try { return JSON.parse(await readFile(path.join(ROOT, rel), 'utf8')); } catch {}
  const res = await fetch(RAW + rel);
  if (!res.ok) return null;
  return res.json();
}
const ok = (label, pass, detail = '') => { console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}${detail ? '  ' + detail : ''}`); if (!pass) process.exitCode = 1; return pass; };
const generatorFile = (version) => version === 'secure-v5' ? 'otc-v5-generator.mjs' : version === 'secure-v4' ? 'otc-v4-generator.mjs' : null;
const tape = (version, input) => version === 'secure-v5' ? createV5DayTape(input) : version === 'secure-v4' ? createV4DayTape(input) : (() => { throw new Error('Unknown generator version'); })();

const [date, symbol, tf, at] = process.argv.slice(2);
if (!date) { console.log('Usage: node verify/verify.mjs YYYY-MM-DD [SYMBOL 1m|price ISO-TIME]'); process.exit(2); }
dateToMs(date);
const reveal = await load(`reveals/${date}.json`);
if (!reveal) { console.log(`No reveal for ${date} yet (keys are published after the day ends).`); process.exit(2); }
const commitment = await load(`commitments/days/${date}.json`);
const activations = (await load('engines.json')) ?? [];
const file = generatorFile(reveal.version);
const activation = activations.find((a) => a.version === reveal.version);
const activated = reveal.version === 'secure-v4'
  ? !activations.some((a) => a.version !== 'secure-v4' && dateToMs(date) >= Date.parse(a.cutover))
  : !!activation && dateToMs(date) >= Date.parse(activation.cutover) && Date.parse(activation.createdAt) <= Date.parse(activation.cutover) - 6 * 3_600_000;

ok('commitment was published before the day started', !!commitment && Date.parse(commitment.publishedAt) < dateToMs(date), commitment?.publishedAt ?? 'missing');
ok('SHA-256(dayKey) equals the published commitment', commitment && commitmentOf(reveal.dayKey) === commitment.commitment && reveal.commitment === commitment.commitment);
ok('generator version was publicly authorized for this day', activated, reveal.version);
// A pre-announcement commitment may name v4; the later public activation is
// authoritative for v5. Commitments written after that activation must agree.
const transition = reveal.version === 'secure-v5' && commitment?.version === 'secure-v4' && activation && Date.parse(commitment.publishedAt) < Date.parse(activation.createdAt);
ok('commitment and reveal name the activated generator', !!file && !!commitment && (transition || (commitment.version === reveal.version && commitment.generatorSha256 === reveal.generatorSha256)));
if (!file) throw new Error('Unknown generator version');
const generatorSource = await readFile(path.join(ROOT, `generator/${file}`));
ok('generator file matches the hash in the reveal', createHash('sha256').update(generatorSource).digest('hex') === reveal.generatorSha256 && (!activation || activation.generatorSha256 === reveal.generatorSha256));

const prevDate = msToDate(dateToMs(date) - DAY_MS);
const prev = await load(`reveals/${prevDate}.json`);
if (prev) {
  let chain = true;
  for (const [id, m] of Object.entries(reveal.markets)) {
    const p = prev.markets[id];
    if (!p) continue;
    const previousTape = tape(prev.version, { dayKey: prev.dayKey, date: prevDate, symbol: id, volatility: p.volatility, startPrice: p.startPrice, endLog: p.endLog });
    if (previousTape.nextStart() !== m.startPrice) { chain = false; console.log(`   ${id}: previous close ${previousTape.nextStart()} ≠ start ${m.startPrice}`); }
  }
  ok(`every start price equals the previous day's close (${prevDate})`, chain);
} else {
  console.log(`INFO  ${prevDate} has no public reveal (first day): start prices continue the previous version.`);
}

{
  let aligned = true, checked = 0;
  for (const [id, m] of Object.entries(reveal.markets)) {
    if (!(m.referencePrice > 0)) continue;
    const currentTape = tape(reveal.version, { dayKey: reveal.dayKey, date, symbol: id, volatility: m.volatility, startPrice: m.startPrice, endLog: m.endLog });
    const expected = Math.max(-Math.log(1.05), Math.min(Math.log(1.05), Math.log(m.referencePrice / currentTape.endUnaligned())));
    checked++;
    if (Math.abs(expected - m.endLog) > 1e-12) { aligned = false; console.log(`   ${id}: alignment ${m.endLog} ≠ ${expected}`); }
  }
  ok(`end-of-day alignment follows the published real reference prices (${checked} markets, max 5%)`, aligned);
}

if (symbol) {
  const m = reveal.markets[symbol];
  if (!ok(`market ${symbol} is in the reveal`, !!m)) process.exit(1);
  const currentTape = tape(reveal.version, { dayKey: reveal.dayKey, date, symbol, volatility: m.volatility, startPrice: m.startPrice, endLog: m.endLog });
  const ts = Date.parse(at);
  if (tf === 'price') {
    console.log(`PRICE ${symbol} at ${new Date(ts).toISOString()} = ${roundPrice(currentTape.price(ts), m.precision)}`);
  } else {
    const width = TIMEFRAMES[tf] * 1000;
    if (!width) throw new Error('Unknown timeframe');
    const start = Math.floor(ts / width) * width;
    const mine = buildCandleForRule(buildCandle, symbol, m.precision, start, width, start + width, currentTape.price);
    console.log('COMPUTED', JSON.stringify(mine));
    try {
      const res = await fetch(`${SITE}/api/market/history?symbol=${symbol}&tf=${tf}&count=50&before=${start + width}`);
      const body = await res.json();
      const site = body.candles?.find((c) => c.time === start);
      console.log('SITE    ', JSON.stringify(site));
      ok('computed candle equals the candle served by binexc.com', !!site && ['open', 'high', 'low', 'close'].every((k) => site[k] === mine[k]));
    } catch (e) { console.log('INFO  could not reach binexc.com:', e.message); }
  }
}
