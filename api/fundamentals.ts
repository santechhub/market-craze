import { categoriesFor } from "../src/lib/categories.js";
import type { Fundamentals } from "../src/lib/types.js";
import { financials } from "./_lib/financials.js";
import { handle, HttpError, json, pool, regionParam, symbolParam } from "./_lib/util.js";

export const maxDuration = 60;

// GET /api/fundamentals?symbol=NVDA -> { currency, years: [{ end, revenue, operatingIncome }], ... } or null
//   One stock per request, so the CDN keeps each answer for a week no matter which server made it.
//   (A batch kept in one server's memory was lost whenever another server answered.)
// GET /api/fundamentals?symbols=A,B -> { A: {...}, B: {...} } (kept for older app versions; max 30)
export const GET = handle(async (req) => {
  const region = regionParam(req);
  const url = new URL(req.url);
  if (url.searchParams.get("symbol")) {
    const f = await financials(symbolParam(req), region);
    // Found: a week (annual figures change a few times a year). Missing: retry in a few minutes.
    return f ? json(f, 7 * 86400) : json(null, 300);
  }
  const raw = url.searchParams.get("symbols");
  const symbols = raw
    ? [...new Set(raw.toUpperCase().split(",").filter((s) => /^[A-Z0-9.&-]{1,20}$/.test(s)))].slice(0, 30)
    : [...new Set(categoriesFor(region).flatMap((c) => c.tickers))];
  if (!symbols.length) throw new HttpError(400, "no symbols");
  const start = Date.now();
  const entries = await pool(symbols, 4, async (s) =>
    Date.now() - start > 40_000 ? ([s, null] as const) : ([s, await financials(s, region, 250, true)] as const),
  );
  const out: Record<string, Fundamentals> = {};
  for (const [s, f] of entries) if (f) out[s] = f;
  return json(out, Object.keys(out).length === symbols.length ? 86400 : 60);
});
