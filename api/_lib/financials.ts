// Revenue (sales) and operating profit for the last 3 fiscal years, and 1-year daily prices.
//
// Financials: Finnhub "financials as reported" (free tier, SEC 10-K / 20-F filings) for US stocks,
// with Yahoo Finance's fundamentals series as a fallback and as the source for India (NSE).
// Prices: Yahoo Finance's chart endpoint (no key), then FMP. FMP's free plan only serves
// price history for ~87 sample tickers, which is why most charts used to come back empty.
import type { FiscalYear, Fundamentals, PricePoint } from "../../src/lib/types.js";
import { summarize } from "../../src/lib/score.js";
import { cached, env, finnhub, fmp, isoDaysAgo, yahoo, yahooSymbol } from "./util.js";

type Region = "us" | "in";

// ---------- Finnhub: financials as reported ----------

interface FhItem {
  concept?: string;
  label?: string;
  unit?: string;
  value?: number;
}
interface FhReport {
  year?: number;
  form?: string;
  endDate?: string;
  report?: { ic?: FhItem[] | Record<string, number> };
}

const REVENUE = [
  "Revenues",
  "RevenueFromContractWithCustomerExcludingAssessedTax",
  "RevenueFromContractWithCustomerIncludingAssessedTax",
  "SalesRevenueNet",
  "Revenue", // IFRS
  "RevenueFromContractsWithCustomers", // IFRS
  "RevenuesNetOfInterestExpense",
  "OperatingLeasesIncomeStatementLeaseRevenue",
];
const OPERATING = ["OperatingIncomeLoss", "ProfitLossFromOperatingActivities"];

const stripPrefix = (c = "") => c.replace(/^[a-z-]+[_:]/i, "");

function items(ic: FhItem[] | Record<string, number> | undefined): FhItem[] {
  if (!ic) return [];
  if (Array.isArray(ic)) return ic;
  return Object.entries(ic).map(([concept, value]) => ({ concept, value }));
}

function pick(list: FhItem[], concepts: string[], labelRe: RegExp): FhItem | null {
  for (const c of concepts) {
    const hit = list.find((i) => stripPrefix(i.concept) === c && typeof i.value === "number");
    if (hit) return hit;
  }
  return list.find((i) => labelRe.test((i.label ?? "").trim()) && typeof i.value === "number") ?? null;
}

async function fromFinnhub(symbol: string, gapMs: number): Promise<Fundamentals | null> {
  const r = await finnhub<{ data?: FhReport[] }>("/stock/financials-reported", { symbol, freq: "annual" }, gapMs);
  let currency = "USD";
  const years: FiscalYear[] = [];
  for (const rep of (r.data ?? []).filter((d) => d.endDate).sort((a, b) => b.endDate!.localeCompare(a.endDate!))) {
    const list = items(rep.report?.ic);
    const rev = pick(list, REVENUE, /^(total )?(net )?(revenues?|sales)(,? net)?$/i);
    const revenue = rev?.value;
    if (revenue == null || revenue <= 0) continue;
    const operatingIncome =
      pick(list, OPERATING, /^(income|profit) \(?(loss)?\)? ?from operations$|^operating (income|profit)/i)?.value ?? null;
    const end = rep.endDate!.slice(0, 10);
    if (years.some((y) => y.end.slice(0, 4) === end.slice(0, 4))) continue; // amended filings
    const unit = (rev!.unit ?? "").toUpperCase();
    if (/^[A-Z]{3}$/.test(unit) && !years.length) currency = unit;
    years.push({ end, revenue, operatingIncome });
    if (years.length === 3) break;
  }
  return summarize(currency, years.reverse());
}

// ---------- Yahoo: fundamentals time series ----------

interface YPoint {
  asOfDate?: string;
  currencyCode?: string;
  reportedValue?: { raw?: number };
}
interface YSeries {
  meta?: { type?: string[] };
  [k: string]: unknown;
}

async function fromYahoo(symbol: string, region: Region): Promise<Fundamentals | null> {
  const ys = yahooSymbol(symbol, region);
  const now = Math.floor(Date.now() / 1000);
  const r = await yahoo<{ timeseries?: { result?: YSeries[] } }>(
    `/ws/fundamentals-timeseries/v1/finance/timeseries/${encodeURIComponent(ys)}`,
    {
      symbol: ys,
      type: "annualTotalRevenue,annualOperatingIncome",
      period1: String(now - 6 * 365 * 86400),
      period2: String(now),
    },
  );
  const series = (name: string) =>
    ((r.timeseries?.result ?? []).find((s) => s.meta?.type?.[0] === name)?.[name] as (YPoint | null)[] | undefined) ?? [];
  const rev = series("annualTotalRevenue").filter((p): p is YPoint => !!p?.asOfDate && p.reportedValue?.raw != null);
  const op = series("annualOperatingIncome").filter((p): p is YPoint => !!p?.asOfDate && p.reportedValue?.raw != null);
  if (!rev.length) return null;
  const years = rev
    .map((p) => ({
      end: p.asOfDate!,
      revenue: p.reportedValue!.raw!,
      operatingIncome: op.find((o) => o.asOfDate === p.asOfDate)?.reportedValue?.raw ?? null,
    }))
    .sort((a, b) => a.end.localeCompare(b.end));
  return summarize(rev[rev.length - 1].currencyCode ?? (region === "in" ? "INR" : "USD"), years);
}

// ---------- Finnhub basic financials (estimate) ----------

interface FhSeriesPoint {
  period?: string;
  v?: number;
}
interface FhMetricSeries {
  series?: { annual?: Record<string, FhSeriesPoint[] | undefined> };
}

/**
 * Estimate from Finnhub's basic financials (the same free endpoint that gives P/E):
 * sales = sales per share x shares outstanding, operating profit = sales x operating margin.
 * Uses today's share count for every year, so it is approximate.
 */
async function fromFinnhubMetric(symbol: string, gapMs: number): Promise<Fundamentals | null> {
  const [m, p] = await Promise.all([
    finnhub<FhMetricSeries>("/stock/metric", { symbol, metric: "all" }, gapMs),
    finnhub<{ shareOutstanding?: number; currency?: string }>("/stock/profile2", { symbol }, gapMs),
  ]);
  const shares = (p.shareOutstanding ?? 0) * 1e6;
  const sps = m.series?.annual?.salesPerShare ?? [];
  const om = m.series?.annual?.operatingMargin ?? [];
  if (!shares || !sps.length) return null;
  const years: FiscalYear[] = sps
    .filter((s) => s.period && typeof s.v === "number" && s.v > 0)
    .map((s) => {
      const revenue = s.v! * shares;
      const marginRaw = om.find((o) => o.period === s.period)?.v;
      const margin = typeof marginRaw === "number" ? (Math.abs(marginRaw) > 1.5 ? marginRaw / 100 : marginRaw) : null;
      return { end: s.period!, revenue, operatingIncome: margin != null ? revenue * margin : null };
    })
    .sort((a, b) => a.end.localeCompare(b.end));
  const f = summarize(p.currency || "USD", years);
  return f && { ...f, approx: true };
}

/** For /api/status?check=SYMBOL: what each source returns on this deployment. */
export async function diagnose(symbol: string, region: Region) {
  const run = async (name: string, fn: () => Promise<unknown>) => {
    const t = Date.now();
    try {
      const v = await fn();
      const years = (v as Fundamentals | null)?.years?.length;
      const points = Array.isArray(v) ? v.length : undefined;
      return { name, ok: v != null && years !== 0 && points !== 0, ms: Date.now() - t, years, points };
    } catch (e) {
      return { name, ok: false, ms: Date.now() - t, error: e instanceof Error ? e.message : String(e) };
    }
  };
  return Promise.all([
    run("yahoo fundamentals", () => fromYahoo(symbol, region)),
    run("yahoo chart", () => historyYahoo(symbol, region)),
    ...(region === "us"
      ? [
          run("finnhub financials-reported", () => fromFinnhub(symbol, 80)),
          run("finnhub basic financials", () => fromFinnhubMetric(symbol, 80)),
          run("fmp chart", () => historyFmp(symbol)),
          run("tiingo chart", () => historyTiingo(symbol)),
        ]
      : []),
  ]);
}

/**
 * Last 3 fiscal years. null when no source has them. Cached 24h (a few minutes if missing).
 * gapMs spaces Finnhub calls: ~1050 for big batches keeps under the free 60 calls/minute.
 */
export function financials(
  symbol: string,
  region: Region,
  gapMs = 80,
  yahooFirst = false,
): Promise<Fundamentals | null> {
  return cached(
    `fin:${region}:${symbol}`,
    (v) => (v ? 24 * 3600_000 : 10 * 60_000),
    async () => {
      const good = (f: Fundamentals | null) => !!f && f.years.length >= 2;
      if (region === "in") return fromYahoo(symbol, region).catch(() => null);
      // Exact figures first (filings, then Yahoo), then the estimate from basic financials.
      const order = yahooFirst
        ? [() => fromYahoo(symbol, region), () => fromFinnhub(symbol, gapMs)]
        : [() => fromFinnhub(symbol, gapMs), () => fromYahoo(symbol, region)];
      let best: Fundamentals | null = null;
      for (const src of [...order, () => fromFinnhubMetric(symbol, gapMs)]) {
        const f = await src().catch((e) => {
          console.warn(`financials ${symbol}:`, e instanceof Error ? e.message : e);
          return null;
        });
        if (good(f)) return f;
        best ??= f;
      }
      return best;
    },
  );
}

// ---------- 1-year daily closes ----------

interface YChart {
  chart?: {
    result?: {
      timestamp?: number[];
      indicators?: { quote?: { close?: (number | null)[] }[] };
    }[];
  };
}

export async function historyYahoo(symbol: string, region: Region): Promise<PricePoint[]> {
  const r = await yahoo<YChart>(`/v8/finance/chart/${encodeURIComponent(yahooSymbol(symbol, region))}`, {
    range: "1y",
    interval: "1d",
  });
  const res = r.chart?.result?.[0];
  const ts = res?.timestamp ?? [];
  const close = res?.indicators?.quote?.[0]?.close ?? [];
  return ts
    .map((t, i) => ({ date: new Date(t * 1000).toISOString().slice(0, 10), close: close[i] ?? 0 }))
    .filter((p) => p.close > 0);
}

interface FmpBar {
  date: string;
  close?: number;
  price?: number;
}

async function historyFmp(symbol: string): Promise<PricePoint[]> {
  const bars = await fmp<FmpBar[]>("/historical-price-eod/full", { symbol, from: isoDaysAgo(366) });
  return (Array.isArray(bars) ? bars : [])
    .map((b) => ({ date: b.date, close: b.close ?? b.price ?? 0 }))
    .filter((b) => b.close > 0);
}

interface TiingoBar {
  date: string;
  close?: number;
  adjClose?: number;
}

/**
 * Tiingo's free daily prices (needs TIINGO_API_KEY). Used when Yahoo rate-limits the server
 * (HTTP 429) and the stock isn't on FMP's free plan, which otherwise left the chart and buy price blank.
 */
// Tiingo's free plan allows 50 requests an hour, 1,000 a day and 500 different stocks a month.
// Stay under the hourly limit per server instance; stocks that miss out are retried by the page later.
let tiingoHour = 0;
let tiingoCalls = 0;
function tiingoBudget() {
  const hour = Math.floor(Date.now() / 3600_000);
  if (hour !== tiingoHour) {
    tiingoHour = hour;
    tiingoCalls = 0;
  }
  if (tiingoCalls >= 45) throw new Error("tiingo: hourly budget used, try again next hour");
  tiingoCalls++;
}

/** Daily closes only change once a day, so a Tiingo history is kept for 24h. */
function historyTiingo(symbol: string): Promise<PricePoint[]> {
  return cached(`tiingo:${symbol}`, (v) => (v.length > 1 ? 24 * 3600_000 : 60_000), () => fetchTiingo(symbol));
}

async function fetchTiingo(symbol: string): Promise<PricePoint[]> {
  const token = env("TIINGO_API_KEY");
  tiingoBudget();
  const t = symbol.toLowerCase().replace(/\./g, "-");
  const url = `https://api.tiingo.com/tiingo/daily/${encodeURIComponent(t)}/prices?${new URLSearchParams({ startDate: isoDaysAgo(366), token })}`;
  const res = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(6_000) });
  if (!res.ok) throw new Error(`tiingo returned ${res.status}`);
  const bars = (await res.json()) as TiingoBar[];
  return (Array.isArray(bars) ? bars : [])
    // Split-adjusted, like Yahoo's chart, so a stock split doesn't look like a crash.
    .map((b) => ({ date: b.date.slice(0, 10), close: b.adjClose ?? b.close ?? 0 }))
    .filter((b) => b.close > 0);
}

const tidy = (pts: PricePoint[]) => {
  const byDate = new Map(pts.map((p) => [p.date, p]));
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
};

/** US 1-year history: Yahoo first, then FMP, then Tiingo. Cached 6h, or 1 min if empty. */
export function historyUs(symbol: string): Promise<PricePoint[]> {
  return cached(
    `hist:us:${symbol}`,
    (v) => (v.length > 1 ? 6 * 3600_000 : 60_000),
    async () => {
      const y = await historyYahoo(symbol, "us").catch(() => []);
      if (y.length > 20) return tidy(y);
      const f = await historyFmp(symbol).catch(() => []);
      if (f.length > 20) return tidy(f);
      const s = await historyTiingo(symbol).catch(() => []);
      return tidy([y, f, s].sort((a, b) => b.length - a.length)[0]);
    },
  );
}
