import { NAMES } from "../src/lib/categories.js";
import type { CompanyDetail, NewsItem } from "../src/lib/types.js";
import { financials, historyUs } from "./_lib/financials.js";
import { loadCompanyIn } from "./_lib/india.js";
import { toRating } from "./ratings.js";
import { cached, finnhub, fmp, handle, isoDaysAgo, json, regionParam, symbolParam, within } from "./_lib/util.js";

interface FhProfile {
  name?: string;
  logo?: string;
  exchange?: string;
  finnhubIndustry?: string;
  ipo?: string;
  weburl?: string;
  marketCapitalization?: number; // in millions
}
interface FhQuote {
  c: number;
  dp: number | null;
}
interface FhMetric {
  metric?: {
    peTTM?: number;
    peBasicExclExtraTTM?: number;
    peExclExtraTTM?: number;
    epsTTM?: number;
    epsExclExtraItemsTTM?: number;
    epsBasicExclExtraItemsTTM?: number;
    "totalDebt/totalEquityQuarterly"?: number;
    "totalDebt/totalEquityAnnual"?: number;
    "10DayAverageTradingVolume"?: number;
    "3MonthAverageTradingVolume"?: number;
  };
  series?: { annual?: { pe?: { period: string; v: number }[] } };
}
interface FhEarningsResult {
  period: string;
  actual: number | null;
  estimate: number | null;
}
interface FhNews {
  headline: string;
  source: string;
  url: string;
  datetime: number;
}
interface FmpProfile {
  companyName?: string;
  description?: string;
  website?: string;
  ipoDate?: string;
  industry?: string;
}
interface FmpBalance {
  date?: string;
  cashAndShortTermInvestments?: number;
  cashAndCashEquivalents?: number;
}

interface FhEarnings {
  earningsCalendar?: { date: string; epsEstimate: number | null }[];
}
interface FhRec {
  period: string;
  strongBuy: number;
  buy: number;
  hold: number;
  sell: number;
  strongSell: number;
}
interface FmpTarget {
  targetConsensus?: number;
  targetLow?: number;
  targetHigh?: number;
}

const isoDaysAhead = (days: number) => new Date(Date.now() + days * 86400_000).toISOString().slice(0, 10);

const safe = <T>(p: Promise<T>, fallback: T) => p.catch(() => fallback);

/** withHistory=false skips the price history (the app loads the chart separately from /api/history). */
export async function loadCompany(symbol: string, withHistory = true): Promise<CompanyDetail> {
  // Slow-changing fields: cache 12h.
  const base = await cached(`base:${symbol}`, 12 * 3600_000, async () => {
    const [profile, metric, fmpProfile, balance, earnings, recs, target, results] = await Promise.all([
      safe(finnhub<FhProfile>("/stock/profile2", { symbol }), {} as FhProfile),
      safe(finnhub<FhMetric>("/stock/metric", { symbol, metric: "all" }), {} as FhMetric),
      safe(fmp<FmpProfile[]>("/profile", { symbol }), [] as FmpProfile[]),
      safe(fmp<FmpBalance[]>("/balance-sheet-statement", { symbol, limit: "1" }), [] as FmpBalance[]),
      // For the 3-month plan: next report date, analyst consensus trend and the average 12-month target.
      safe(finnhub<FhEarnings>("/calendar/earnings", { symbol, from: isoDaysAgo(0), to: isoDaysAhead(150) }), {} as FhEarnings),
      safe(finnhub<FhRec[]>("/stock/recommendation", { symbol }), [] as FhRec[]),
      safe(fmp<FmpTarget[]>("/price-target-consensus", { symbol }), [] as FmpTarget[]),
      safe(finnhub<FhEarningsResult[]>("/stock/earnings", { symbol, limit: "4" }), [] as FhEarningsResult[]),
    ]);
    const next = [...(earnings.earningsCalendar ?? [])].sort((a, b) => a.date.localeCompare(b.date))[0];
    const recsSorted = (Array.isArray(recs) ? recs : []).sort((a, b) => b.period.localeCompare(a.period));
    const t = Array.isArray(target) ? target[0] : undefined;
    const p2 = fmpProfile[0] ?? {};
    const bs = balance[0] ?? {};
    const m = metric.metric ?? {};
    return {
      name: profile.name || p2.companyName || NAMES[symbol] || symbol,
      logo: profile.logo || undefined,
      exchange: profile.exchange,
      industry: profile.finnhubIndustry || p2.industry,
      ipo: profile.ipo || p2.ipoDate,
      website: profile.weburl || p2.website,
      description: p2.description || "No company description available.",
      marketCap: profile.marketCapitalization ? profile.marketCapitalization * 1e6 : null,
      peRatio: m.peTTM ?? m.peBasicExclExtraTTM ?? m.peExclExtraTTM ?? null,
      cash: bs.cashAndShortTermInvestments ?? bs.cashAndCashEquivalents ?? null,
      cashAsOf: bs.date ? `as of ${bs.date}` : undefined,
      nextEarnings: next ? { date: next.date, epsEstimate: next.epsEstimate ?? null } : null,
      ratingNow: recsSorted[0] ? toRating(recsSorted[0]) : null,
      rating3mAgo: recsSorted[3] ? toRating(recsSorted[3]) : null,
      epsTTM: m.epsTTM ?? m.epsExclExtraItemsTTM ?? m.epsBasicExclExtraItemsTTM ?? null,
      // The company's own year-end P/E for the last 5 years, newest first.
      peHistory: (metric.series?.annual?.pe ?? [])
        .slice()
        .sort((a, b) => b.period.localeCompare(a.period))
        .slice(0, 5)
        .map((p) => p.v),
      debtToEquity: m["totalDebt/totalEquityQuarterly"] ?? m["totalDebt/totalEquityAnnual"] ?? null,
      avgVolume10d: m["10DayAverageTradingVolume"] ?? null,
      avgVolume3m: m["3MonthAverageTradingVolume"] ?? null,
      earningsHistory: (Array.isArray(results) ? results : [])
        .filter((r) => r.actual != null && r.estimate != null)
        .map((r) => ({ period: r.period, actual: r.actual!, estimate: r.estimate! })),
      analystTarget: t?.targetConsensus
        ? { mean: t.targetConsensus, low: t.targetLow ?? null, high: t.targetHigh ?? null }
        : null,
    };
  });

  // Fast-changing fields: cache 2-5 min.
  const [quote, news, history, fundamentals] = await Promise.all([
    cached(`quote:${symbol}`, 2 * 60_000, () => finnhub<FhQuote>("/quote", { symbol })),
    cached(`news:${symbol}`, 15 * 60_000, () =>
      safe(finnhub<FhNews[]>("/company-news", { symbol, from: isoDaysAgo(14), to: isoDaysAgo(0) }), []),
    ),
    withHistory ? historyUs(symbol) : Promise.resolve([]), // cached on its own; failures retry in minutes
    within(financials(symbol, "us"), 5_000, null), // never hold the page for this; it keeps loading for next time
  ]);

  const items: NewsItem[] = news
    .filter((n) => n.headline)
    .sort((a, b) => b.datetime - a.datetime)
    .slice(0, 15)
    .map(({ headline, source, url, datetime }) => ({ headline, source, url, datetime }));

  return { symbol, ...base, history, fundamentals, price: quote.c, changePct: quote.dp ?? 0, news: items };
}

// GET /api/company?symbol=NVDA
export const GET = handle(async (req) => {
  const symbol = symbolParam(req);
  const india = regionParam(req) === "in";
  const c = india ? await loadCompanyIn(symbol, false) : await loadCompany(symbol, false);
  // Short cache when the 3-year figures weren't ready yet, so they appear on the next visit.
  return json(c, c.fundamentals ? 120 : 20);
});
