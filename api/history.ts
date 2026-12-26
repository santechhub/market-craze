import { historyUs } from "./_lib/financials.js";
import { historyInFor } from "./_lib/india.js";
import { handle, json, regionParam, symbolParam } from "./_lib/util.js";

// GET /api/history?symbol=NVDA -> [{ date, close }] for the last year (loaded separately so the page shows right away)
export const GET = handle(async (req) => {
  const symbol = symbolParam(req);
  const h = regionParam(req) === "in" ? await historyInFor(symbol) : await historyUs(symbol);
  return json(h, h.length > 1 ? 6 * 3600 : 30); // daily closes: let the CDN share them for 6h
});
