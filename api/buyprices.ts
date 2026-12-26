import { buyLevel, type BuyLevel } from "../src/lib/buyPrice.js";
import { historyUs } from "./_lib/financials.js";
import { historyInFor } from "./_lib/india.js";
import { handle, HttpError, json, pool, regionParam, within } from "./_lib/util.js";

export const maxDuration = 60;

// GET /api/buyprices?symbols=NVDA,AAPL -> { NVDA: { target, ceiling } } for the stock lists (max 60).
// Uses the same cached 1-year history as the stock page's chart; no AI and no paid data.
export const GET = handle(async (req) => {
  const raw = new URL(req.url).searchParams.get("symbols") ?? "";
  const symbols = [...new Set(raw.toUpperCase().split(",").filter((s) => /^[A-Z0-9.&-]{1,20}$/.test(s)))].slice(0, 60);
  if (!symbols.length) throw new HttpError(400, "no symbols");
  const history = regionParam(req) === "in" ? historyInFor : historyUs;

  const levels = await pool(symbols, 4, async (s) => {
    const h = await within(history(s).catch(() => []), 8_000, []);
    return [s, buyLevel(h)] as const;
  });
  const out: Record<string, BuyLevel> = {};
  for (const [s, l] of levels) if (l) out[s] = l;
  // The levels move once a day; cache longer when every stock came back.
  return json(out, Object.keys(out).length === symbols.length ? 6 * 3600 : 120);
});
