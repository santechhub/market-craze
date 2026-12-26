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

export const maxDuration = 60;

const lastGood: Record<string, { at: number; data: CategoryTop[] }> = {};

/**
 * Our own CDN-cached endpoints (/api/ratings, /api/fundamentals). When their cache is cold they take
 * a minute or more, so wait at most a few seconds and rank with what we have; they keep filling in.
 */
async function own<T>(req: Request, path: string, fallback: T): Promise<T> {
  try {
    const res = await fetch(new URL(path, req.url), { signal: AbortSignal.timeout(9_000) });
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
/**
 * 3-year figures for many stocks, one CDN-cached request each (see api/fundamentals.ts).
 * Waits at most budgetMs overall; anything still loading is left out this time and shows up on a later refresh.
 */
async function fundamentalsFor(req: Request, symbols: string[], region: "us" | "in", budgetMs = 9_000) {
  const out: Record<string, Fundamentals> = {};
  const deadline = Date.now() + budgetMs;
  await pool(symbols, 10, async (s) => {
    const left = deadline - Date.now();
    if (left < 300) return;
    try {
      const res = await fetch(
        new URL(`/api/fundamentals?symbol=${encodeURIComponent(s)}${region === "in" ? "&region=in" : ""}`, req.url),
        { signal: AbortSignal.timeout(left) },
      );
      if (!res.ok) return;
      const f = (await res.json()) as Fundamentals | null;
      if (f?.years?.length) out[s] = f;
    } catch {
      // still loading or failed; try again on the next refresh
    }
  });
  return out;
}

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

/** ?cats=ai,cyber picks which sectors to load; missing or unknown ids mean all of them. */
function chosen(req: Request, all: CategoryDef[]) {
  const ids = new Set((new URL(req.url).searchParams.get("cats") ?? "").split(",").filter(Boolean));
  const picked = all.filter((c) => ids.has(c.id));
  return picked.length ? picked : all;
}

async function topIndia(req: Request, cats: CategoryDef[]) {
  const symbols = [...new Set(cats.flatMap((c) => c.tickers))];
  const fin = await fundamentalsFor(req, symbols, "in");
  const quotes = await quotesIn(symbols); // one Upstox call for every sector
  if (!quotes.length) throw new Error("No NSE quotes returned");
  const bySymbol = new Map(quotes.map((q) => [q.symbol, q]));
  const changes = Object.fromEntries(quotes.map((q) => [q.symbol, q.changePct]));
  // No financials at all: fall back to today's movers.
  const haveFin = Object.keys(fin).length > 0;
  return cats.map((c): CategoryTop => {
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
  const cats = chosen(req, region === "in" ? CATEGORIES_IN : CATEGORIES);
  const key = `${region}:${cats.map((c) => c.id).join(",")}`;
  const hit = lastGood[key];
  if (hit && Date.now() - hit.at < 4 * 60_000) return json(hit.data, 300);
  if (region === "in") {
    const data = await topIndia(req, cats);
    const full = data.every((c) => c.top.every((q) => q.fundamentals));
    if (full) lastGood[key] = { at: Date.now(), data };
    return json(data, full ? 120 : 30);
  }

  const [ratings, fin] = await Promise.all([
    own<Record<string, Rating>>(req, "/api/ratings", {}),
    fundamentalsFor(req, [...new Set(cats.flatMap((c) => c.tickers))], "us"),
  ]);
  const picks = pick(cats, fin, ratings);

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
  const allSymbols = new Set(cats.flatMap((c) => c.tickers));
  const complete =
    bySymbol.size === symbols.length && Object.keys(fin).length >= allSymbols.size * 0.9 && Object.keys(ratings).length > 0;
  if (complete) lastGood[key] = { at: Date.now(), data };
  else console.warn(`top: ${symbols.length - bySymbol.size} quotes missing (${firstError})`);
  return json(data, complete ? 300 : 30);
});
