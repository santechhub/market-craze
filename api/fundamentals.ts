import { categoriesFor } from "../src/lib/categories.js";
import type { Fundamentals } from "../src/lib/types.js";
import { financials } from "./_lib/financials.js";
import { handle, json, pool, regionParam } from "./_lib/util.js";

// Annual figures change a few times a year, so the CDN keeps this for a day
// and serves the old copy for up to a week while it refreshes.
export const maxDuration = 60;
const BUDGET_MS = 40_000;

// GET /api/fundamentals                -> every sector stock in the region
// GET /api/fundamentals?symbols=A,B,C  -> just these (watchlist, max 30)
// Response: { NVDA: { currency, years: [{ end, revenue, operatingIncome }], revenueGrowth, profitGrowth, margin }, ... }
export const GET = handle(async (req) => {
  const region = regionParam(req);
  const raw = new URL(req.url).searchParams.get("symbols");
  const requested = raw
    ? [...new Set(raw.toUpperCase().split(",").filter((s) => /^[A-Z0-9.&-]{1,20}$/.test(s)))].slice(0, 30)
    : null;
  const symbols = requested ?? [...new Set(categoriesFor(region).flatMap((c) => c.tickers))];
  const big = symbols.length > 30;
  // Stop starting new lookups after the budget; finished ones stay cached in this instance,
  // so the next call (30 s later from /api/top) carries on where this one stopped.
  const start = Date.now();
  let skipped = 0;
  const entries = await pool(symbols, 4, async (s) => {
    if (Date.now() - start > BUDGET_MS) {
      skipped++;
      return [s, null] as const;
    }
    return [s, await financials(s, region, big ? 1050 : 250, big)] as const;
  });
  const out: Record<string, Fundamentals> = {};
  for (const [s, f] of entries) if (f) out[s] = f;

  const complete = !skipped && Object.keys(out).length >= symbols.length * 0.8;
  return json(out, complete ? 86400 : 60);
});
