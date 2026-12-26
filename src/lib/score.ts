// Ranking by the last 3 fiscal years of revenue (sales) and operating profit.
// Shared by the API (sector top 5) and the app (watchlist, sample data).
import type { FiscalYear, Fundamentals } from "./types.js";

/** Rough USD rates so companies that report in other currencies can be compared on size. */
const USD_PER: Record<string, number> = {
  USD: 1, INR: 0.012, CNY: 0.14, HKD: 0.13, JPY: 0.0067, EUR: 1.08, GBP: 1.27, CAD: 0.73, BRL: 0.18,
  TWD: 0.031, KRW: 0.00072, SGD: 0.75, AUD: 0.66, CHF: 1.13, ILS: 0.27, SEK: 0.095,
};
export const toUsd = (v: number, currency: string) => v * (USD_PER[currency] ?? 1);

const cagr = (first: number, last: number, years: number) =>
  first > 0 && last > 0 && years > 0 ? ((last / first) ** (1 / years) - 1) * 100 : null;

/** Builds the summary from up to 3 fiscal years (oldest first). */
export function summarize(currency: string, all: FiscalYear[]): Fundamentals | null {
  const years = all.filter((y) => y.revenue > 0).slice(-3);
  if (!years.length) return null;
  const first = years[0];
  const last = years[years.length - 1];
  const span = years.length - 1;
  const ops = years.map((y) => y.operatingIncome);
  return {
    currency,
    years,
    revenueGrowth: cagr(first.revenue, last.revenue, span),
    profitGrowth: ops.every((o) => o != null && o > 0) ? cagr(ops[0]!, ops[ops.length - 1]!, span) : null,
    margin: last.operatingIncome != null ? (last.operatingIncome / last.revenue) * 100 : null,
  };
}

/** Percentile (0..1) of each value among the others; missing values get 0. */
function percentiles(values: (number | null)[]): number[] {
  const present = values.filter((v): v is number => v != null && Number.isFinite(v)).sort((a, b) => a - b);
  return values.map((v) => {
    if (v == null || !Number.isFinite(v) || !present.length) return 0;
    if (present.length === 1) return 1;
    // average rank for ties
    const lo = present.indexOf(v);
    const hi = present.lastIndexOf(v);
    return (lo + hi) / 2 / (present.length - 1);
  });
}

/**
 * Weights, in order of importance (sales and operating profit come first):
 *   3-year sales total 25%, sales growth 20%, 3-year operating profit total 25%,
 *   operating profit trend 10%, latest operating margin 10%, extra (analyst consensus or AI signal) 10%.
 * Without an extra factor its weight is spread over the rest.
 */
export const WEIGHTS = { sales: 25, salesGrowth: 20, profit: 25, profitTrend: 10, margin: 10, extra: 10 };

export interface Scored<T> {
  item: T;
  score: number;
}

/** Scores 0..100 relative to the group. Stocks with no financials sink to the bottom. */
export function rankByFundamentals<T>(
  items: T[],
  get: (t: T) => Fundamentals | null | undefined,
  extra?: (t: T) => number | null | undefined,
): Scored<T>[] {
  const f = items.map(get);
  const sum = (x: Fundamentals | null | undefined, k: "revenue" | "operatingIncome") =>
    x ? x.years.reduce((a, y) => a + (y[k] ?? 0), 0) / x.years.length : null; // average per year
  const sales = percentiles(f.map((x) => (x ? toUsd(sum(x, "revenue")!, x.currency) : null)));
  const salesGrowth = percentiles(f.map((x) => x?.revenueGrowth ?? null));
  const profit = percentiles(
    f.map((x) => (x && x.years.some((y) => y.operatingIncome != null) ? toUsd(sum(x, "operatingIncome")!, x.currency) : null)),
  );
  // Profit trend: growth when profitable every year, otherwise the change in margin.
  const profitTrend = percentiles(
    f.map((x) => {
      if (!x || x.years.length < 2) return null;
      if (x.profitGrowth != null) return x.profitGrowth;
      const m = (y: FiscalYear) => (y.operatingIncome != null ? (y.operatingIncome / y.revenue) * 100 : null);
      const a = m(x.years[0]);
      const b = m(x.years[x.years.length - 1]);
      return a != null && b != null ? b - a - 100 : null; // below every positive growth rate
    }),
  );
  const margin = percentiles(f.map((x) => x?.margin ?? null));
  const ex = extra ? percentiles(items.map((t) => extra(t) ?? null)) : null;
  const w = WEIGHTS;
  const total = w.sales + w.salesGrowth + w.profit + w.profitTrend + w.margin + (ex ? w.extra : 0);

  return items
    .map((item, i) => {
      if (!f[i]) return { item, score: 0, tie: ex ? ex[i] : 0 }; // below every company with financials
      const s =
        sales[i] * w.sales +
        salesGrowth[i] * w.salesGrowth +
        profit[i] * w.profit +
        profitTrend[i] * w.profitTrend +
        margin[i] * w.margin +
        (ex ? ex[i] * w.extra : 0);
      return { item, score: Math.max(1, Math.round((s / total) * 100)), tie: ex ? ex[i] : 0 };
    })
    .sort((a, b) => b.score - a.score || b.tie - a.tie)
    .map(({ item, score }) => ({ item, score }));
}

const SYM: Record<string, string> = { USD: "$", INR: "₹", EUR: "€", GBP: "£", JPY: "¥", CNY: "CN¥" };

export function money(v: number | null | undefined, currency = "USD") {
  if (v == null || !Number.isFinite(v)) return "—";
  const s = SYM[currency] ?? `${currency} `;
  const a = Math.abs(v);
  const sign = v < 0 ? "-" : "";
  if (currency === "INR") {
    // Indian convention: crore (1e7)
    if (a >= 1e12) return `${sign}${s}${(a / 1e12).toFixed(2)}L Cr`;
    if (a >= 1e7) return `${sign}${s}${Math.round(a / 1e7).toLocaleString("en-IN")} Cr`;
  }
  if (a >= 1e12) return `${sign}${s}${(a / 1e12).toFixed(2)}T`;
  if (a >= 1e9) return `${sign}${s}${(a / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `${sign}${s}${(a / 1e6).toFixed(0)}M`;
  return `${sign}${s}${a.toFixed(0)}`;
}

/** "14%", "0.4%", "-3%" (never "-0%"). */
export const pctText = (v: number) => {
  const r = Math.abs(v) < 1 ? +v.toFixed(1) : Math.round(v);
  return `${r === 0 ? 0 : r}%`;
};

const g = (v: number | null) => (v == null ? null : `${v >= 0 ? "+" : ""}${v.toFixed(0)}%/yr`);

/** One line for lists: "Sales $130.5B (+62%/yr) · Op. profit $81.5B (62% margin)". */
export function shortSummary(f: Fundamentals) {
  const last = f.years[f.years.length - 1];
  const sales = `Sales ${f.approx ? "≈" : ""}${money(last.revenue, f.currency)}${f.years.length > 1 && g(f.revenueGrowth) ? ` (${g(f.revenueGrowth)})` : ""}`;
  if (last.operatingIncome == null) return sales;
  const op = `${last.operatingIncome < 0 ? "Op. loss" : "Op. profit"} ${money(Math.abs(last.operatingIncome), f.currency)}`;
  return `${sales} · ${op}${f.margin != null ? ` (${pctText(f.margin)} margin)` : ""}`;
}

const fy = (y: FiscalYear) => `FY${y.end.slice(0, 4)}`;

/** A sentence or two for the company page and watchlist. */
export function longSummary(f: Fundamentals) {
  const first = f.years[0];
  const last = f.years[f.years.length - 1];
  const n = f.years.length;
  const parts: string[] = [];
  if (n === 1) {
    parts.push(`Sales were ${money(last.revenue, f.currency)} in ${fy(last)}.`);
  } else {
    const dir = last.revenue >= first.revenue ? "grew" : "fell";
    parts.push(
      `Sales ${dir} from ${money(first.revenue, f.currency)} in ${fy(first)} to ${money(last.revenue, f.currency)} in ${fy(last)}` +
        (f.revenueGrowth != null ? ` (${f.revenueGrowth >= 0 ? "+" : ""}${f.revenueGrowth.toFixed(0)}% a year).` : "."),
    );
  }
  const o0 = first.operatingIncome;
  const o1 = last.operatingIncome;
  if (o1 != null) {
    if (n > 1 && o0 != null) {
      if (o0 > 0 && o1 > 0) {
        parts.push(
          `Operating profit ${o1 >= o0 ? "rose" : "fell"} from ${money(o0, f.currency)} to ${money(o1, f.currency)}, a ${pctText(f.margin!)} margin.`,
        );
      } else if (o0 <= 0 && o1 > 0) {
        parts.push(`It turned an operating loss into a ${money(o1, f.currency)} operating profit (${pctText(f.margin!)} margin).`);
      } else if (o1 <= 0) {
        parts.push(`It made an operating loss of ${money(-o1, f.currency)} in ${fy(last)}.`);
      } else {
        parts.push(`Operating profit was ${money(o1, f.currency)} (${pctText(f.margin!)} margin).`);
      }
    } else {
      parts.push(`Operating ${o1 >= 0 ? "profit" : "loss"} was ${money(Math.abs(o1), f.currency)}.`);
    }
  }
  return parts.join(" ");
}
