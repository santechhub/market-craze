// Revenue (sales) and operating profit for the last 3 fiscal years, and 1-year daily prices.
//
// Financials: Finnhub "financials as reported" (free tier, SEC 10-K / 20-F filings) for US stocks,
// with Yahoo Finance's fundamentals series as a fallback and as the source for India (NSE).
// Prices: Yahoo Finance's chart endpoint (no key), then FMP. FMP's free plan only serves
// price history for ~87 sample tickers, which is why most charts used to come back empty.
import type { FiscalYear, Fundamentals, PricePoint } from "../../src/lib/types.js";
import { summarize } from "../../src/lib/score.js";
import { cached, finnhub, fmp, isoDaysAgo, yahoo, yahooSymbol } from "./util.js";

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
      if (region === "us" && yahooFirst) {
        // Batch mode: Yahoo has no per-minute cap, which leaves Finnhub's 60 calls/minute for ratings and quotes.
        const y = await fromYahoo(symbol, region).catch(() => null);
        if (y && y.years.length >= 2) return y;
        return (await fromFinnhub(symbol, gapMs).catch(() => null)) ?? y;
      }
      if (region === "us") {
        const f = await fromFinnhub(symbol, gapMs).catch(() => null);
        if (f && f.years.length >= 2) return f;
        return (await fromYahoo(symbol, region).catch(() => null)) ?? f;
      }
      return fromYahoo(symbol, region).catch(() => null);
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

const tidy = (pts: PricePoint[]) => {
  const byDate = new Map(pts.map((p) => [p.date, p]));
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
};

/** US 1-year history: Yahoo first, FMP as a fallback. Cached 6h, or 5 min if empty. */
export function historyUs(symbol: string): Promise<PricePoint[]> {
  return cached(
    `hist:us:${symbol}`,
    (v) => (v.length > 1 ? 6 * 3600_000 : 5 * 60_000),
    async () => {
      const y = await historyYahoo(symbol, "us").catch(() => []);
      if (y.length > 20) return tidy(y);
      const f = await historyFmp(symbol).catch(() => []);
      return tidy(f.length > y.length ? f : y);
    },
  );
}
