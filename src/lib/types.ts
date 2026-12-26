export type Region = "us" | "in";

export interface CategoryDef {
  id: string;
  name: string;
  emoji: string;
  tickers: string[];
}

export interface Quote {
  symbol: string;
  name: string;
  price: number;
  change: number;
  changePct: number;
  /** Wall Street analyst consensus (US only). */
  rating?: Rating;
  /** Last 3 fiscal years of revenue and operating profit. */
  fundamentals?: Fundamentals;
}

export interface FiscalYear {
  /** Fiscal year end, YYYY-MM-DD. */
  end: string;
  revenue: number;
  operatingIncome: number | null;
}

export interface Fundamentals {
  /** Reporting currency, e.g. USD, INR, CNY. */
  currency: string;
  /** Oldest first, at most 3. */
  years: FiscalYear[];
  /** Compound annual revenue growth across the years shown, in %. */
  revenueGrowth: number | null;
  /** Compound annual operating profit growth, in % (null if a year was a loss). */
  profitGrowth: number | null;
  /** Latest year's operating margin, in %. */
  margin: number | null;
  /** True when estimated (sales per share x shares, margin x sales) rather than reported. */
  approx?: boolean;
  /** 0-100, relative to the other stocks it was ranked with. */
  score?: number;
}

export interface Rating {
  label: "Strong Buy" | "Buy" | "Hold" | "Sell" | "Strong Sell";
  /** -2 (all strong sell) .. +2 (all strong buy) */
  score: number;
  analysts: number;
}

export interface CategoryTop {
  id: string;
  name: string;
  emoji: string;
  /** Top 5 by 3-year revenue and operating profit (analyst consensus as a minor factor in the US). */
  top: Quote[];
}

export interface PricePoint {
  date: string;
  close: number;
}

export interface NewsItem {
  headline: string;
  source: string;
  url: string;
  datetime: number;
}

export interface CompanyDetail {
  symbol: string;
  name: string;
  logo?: string;
  exchange?: string;
  industry?: string;
  ipo?: string;
  website?: string;
  description: string;
  price: number;
  changePct: number;
  marketCap?: number | null;
  peRatio?: number | null;
  cash?: number | null;
  cashAsOf?: string;
  fundamentals?: Fundamentals | null;
  /** Next scheduled quarterly report (US only), with the expected earnings per share if known. */
  nextEarnings?: { date: string; epsEstimate: number | null } | null;
  /** Wall Street consensus now and about 3 months ago (US only). */
  ratingNow?: Rating | null;
  rating3mAgo?: Rating | null;
  /** Earnings per share over the last 12 months (US only). */
  epsTTM?: number | null;
  /** The company's own year-end P/E ratios, newest first, up to 5 years. */
  peHistory?: number[];
  /** Total debt divided by shareholders' equity. */
  debtToEquity?: number | null;
  /** Average daily volume (millions of shares) over 10 days and 3 months. */
  avgVolume10d?: number | null;
  avgVolume3m?: number | null;
  /** Last quarters' reported earnings per share against the estimate, newest first. */
  earningsHistory?: { period: string; actual: number; estimate: number }[];
  /** Average analyst 12-month price target (only when the data source provides it). */
  analystTarget?: { mean: number; low: number | null; high: number | null } | null;
  history: PricePoint[];
  news: NewsItem[];
}

export type Stance = "bullish" | "neutral" | "bearish";

/** Guidance label shown on watchlists. An estimate, never advice. */
export type Signal = "buy" | "hold" | "sell";

export interface Outlook {
  stance: Stance;
  signal: Signal;
  signalReason: string;
  confidence: "low" | "medium" | "high";
  range6m: { low: number; high: number };
  range12m: { low: number; high: number };
  summary: string;
  drivers: string[];
  risks: string[];
  generatedAt: string;
}
