import { CATEGORIES, CATEGORIES_IN, NAMES } from "../src/lib/categories.js";
import { rankByFundamentals } from "../src/lib/score.js";
import type { CategoryDef, CategoryTop, Fundamentals, Quote, Rating } from "../src/lib/types.js";
import { quotesIn } from "./_lib/india.js";
import { cached, finnhub, handle, json, pool, regionParam } from "./_lib/util.js";

interface FinnhubQuote {
  c: number; // current
  d: number | null; // change
  dp: number | null; // % change
}

// Cold start can fetch ratings (~75 s) and then financials (~75 s) at Finnhub's free pace.
export const maxDuration = 300;

const lastGood: Record<string, { at: number; data: CategoryTop[] }> = {};

/** Our own CDN-cached endpoints (/api/ratings, /api/fundamentals), so this stays fast after the first call. */
async function own<T>(req: Request, path: string, fallback: T): Promise<T> {
  try {
    const res = await fetch(new URL(path, req.url));
    if (!res.ok) throw new Error(`${path} returned ${res.status}`);
    return (await res.json()) as T;
  } catch (e) {
    console.warn(e);
    return fallback;
  }
}

/**
 * Top 5 per sector, ranked mainly on the last 3 years of sales and operating profit
 * (see src/lib/score.ts). US adds Wall Street analyst consensus as a minor factor.
 */
function pick(cats: CategoryDef[], fin: Record<string, Fundamentals>, ratings: Record<string, Rating>) {
  return cats.map((c) => ({
    c,
    ranked: rankByFundamentals(
      c.tickers,
      (s) => fin[s],
      Object.keys(ratings).length ? (s) => ratings[s]?.score : undefined,
    ).slice(0, 5),
  }));
}

async function topIndia(req: Request) {
  const fin = await own<Record<string, Fundamentals>>(req, "/api/fundamentals?region=in", {});
  const symbols = [...new Set(CATEGORIES_IN.flatMap((c) => c.tickers))];
  const quotes = await quotesIn(symbols); // one Upstox call for every sector
  if (!quotes.length) throw new Error("No NSE quotes returned");
  const bySymbol = new Map(quotes.map((q) => [q.symbol, q]));
  const changes = Object.fromEntries(quotes.map((q) => [q.symbol, q.changePct]));
  // No financials at all: fall back to today's movers.
  const haveFin = Object.keys(fin).length > 0;
  return CATEGORIES_IN.map((c): CategoryTop => {
    const ranked = haveFin
      ? rankByFundamentals(c.tickers, (s) => fin[s], (s) => changes[s])
      : c.tickers.map((s) => ({ item: s, score: 0 })).sort((a, b) => (changes[b.item] ?? -1e9) - (changes[a.item] ?? -1e9));
    const top = ranked
      .map(({ item, score }): Quote | undefined => {
        const q = bySymbol.get(item);
        return q && { ...q, fundamentals: fin[item] ? { ...fin[item], score } : undefined };
      })
      .filter((q): q is Quote => !!q)
      .slice(0, 5);
    return { id: c.id, name: c.name, emoji: c.emoji, top };
  });
}

// GET /api/top
//   Per sector, the top 5 by 3-year sales and operating profit, with live prices.
export const GET = handle(async (req) => {
  const region = regionParam(req);
  const hit = lastGood[region];
  if (hit && Date.now() - hit.at < 4 * 60_000) return json(hit.data, 300);
  if (region === "in") {
    const data = await topIndia(req);
    lastGood.in = { at: Date.now(), data };
    return json(data, 120);
  }

  // Sequential on purpose: both use Finnhub's 60 calls/minute when the CDN copy is cold.
  const ratings = await own<Record<string, Rating>>(req, "/api/ratings", {});
  const fin = await own<Record<string, Fundamentals>>(req, "/api/fundamentals", {});
  if (!Object.keys(fin).length && !Object.keys(ratings).length) throw new Error("No financials or ratings available");
  const picks = pick(CATEGORIES, fin, ratings);

  const symbols = [...new Set(picks.flatMap((p) => p.ranked.map((r) => r.item)))];
  let firstError = "";
  const quotes = await pool(symbols, 4, async (symbol): Promise<Quote | null> => {
    try {
      const q = await cached(`quote:${symbol}`, 4 * 60_000, () => finnhub<FinnhubQuote>("/quote", { symbol }));
      if (!q.c) return null;
      return { symbol, name: NAMES[symbol] ?? symbol, price: q.c, change: q.d ?? 0, changePct: q.dp ?? 0 };
    } catch (e) {
      firstError ||= e instanceof Error ? e.message : String(e);
      return null;
    }
  });
  const bySymbol = new Map(quotes.filter((q): q is Quote => q !== null).map((q) => [q.symbol, q]));
  if (bySymbol.size === 0) throw new Error(`No quotes returned: ${firstError}`);

  const data: CategoryTop[] = picks.map(({ c, ranked }) => ({
    id: c.id,
    name: c.name,
    emoji: c.emoji,
    top: ranked
      .map(({ item, score }): Quote | undefined => {
        const q = bySymbol.get(item);
        return (
          q && {
            ...q,
            rating: ratings[item],
            fundamentals: fin[item] ? { ...fin[item], score } : undefined,
          }
        );
      })
      .filter((q): q is Quote => !!q),
  }));

  // Only cache a complete answer for long; retry soon if some quotes were missing.
  const complete = bySymbol.size === symbols.length && Object.keys(fin).length > 0;
  if (complete) lastGood.us = { at: Date.now(), data };
  else console.warn(`top: ${symbols.length - bySymbol.size} quotes missing (${firstError})`);
  return json(data, complete ? 300 : 20);
});
