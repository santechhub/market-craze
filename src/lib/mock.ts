// Deterministic sample data so the app works before API keys exist.
import { categoriesFor, namesFor } from "./categories";
import { rankByFundamentals, summarize } from "./score";
import type { CategoryTop, CompanyDetail, Fundamentals, Outlook, PricePoint, Quote, Region } from "./types";

function seeded(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h = h ^ (h >>> 16);
    return (h >>> 0) / 4294967296;
  };
}

export function mockQuote(symbol: string, region: Region = "us"): Quote {
  const r = seeded(symbol + new Date().toDateString());
  const price = (20 + r() * 480) * (region === "in" ? 10 : 1);
  const changePct = (r() - 0.45) * 8;
  return { symbol, name: namesFor(region)[symbol] ?? symbol, price, change: (price * changePct) / 100, changePct };
}

const LABELS = ["Strong Buy", "Buy", "Hold", "Sell", "Strong Sell"] as const;

export function mockFundamentals(symbol: string, region: Region = "us"): Fundamentals {
  const r = seeded(symbol + "f");
  let revenue = (2 + r() * 120) * 1e9 * (region === "in" ? 8 : 1);
  const growth = 0.85 + r() * 0.5; // -15%..+35% a year
  let margin = -0.1 + r() * 0.45;
  const year = new Date().getFullYear() - 1;
  const years = [2, 1, 0].map((ago) => {
    const y = { end: `${year - ago}-12-31`, revenue: Math.round(revenue), operatingIncome: Math.round(revenue * margin) };
    revenue *= growth;
    margin += (r() - 0.4) * 0.06;
    return y;
  });
  return summarize(region === "in" ? "INR" : "USD", years)!;
}

export function mockTop(region: Region = "us"): CategoryTop[] {
  return categoriesFor(region).map((c) => {
    const rating = (s: string) => {
      const score = +(seeded(s + "r")() * 3.2 - 1.2).toFixed(2);
      const idx = score >= 1.2 ? 0 : score >= 0.5 ? 1 : score > -0.5 ? 2 : score > -1.2 ? 3 : 4;
      return { label: LABELS[idx], score, analysts: 20 + Math.round(score * 5 + 10) };
    };
    const ranked = rankByFundamentals(
      c.tickers,
      (s) => mockFundamentals(s, region),
      region === "us" ? (s) => rating(s).score : undefined,
    ).slice(0, 5);
    const top = ranked.map(({ item, score }) => ({
      ...mockQuote(item, region),
      rating: region === "us" ? rating(item) : undefined,
      fundamentals: { ...mockFundamentals(item, region), score },
    }));
    return { id: c.id, name: c.name, emoji: c.emoji, top };
  });
}

function mockHistory(symbol: string, end: number): PricePoint[] {
  const r = seeded(symbol);
  const pts: PricePoint[] = [];
  let p = 100;
  const today = new Date();
  for (let i = 365; i >= 0; i -= 1) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    if (d.getDay() === 0 || d.getDay() === 6) continue;
    p = p * (1 + (r() - 0.48) * 0.035);
    pts.push({ date: d.toISOString().slice(0, 10), close: p });
  }
  const scale = end / pts[pts.length - 1].close;
  return pts.map((x) => ({ ...x, close: +(x.close * scale).toFixed(2) }));
}

export function mockCompany(symbol: string, region: Region = "us"): CompanyDetail {
  const q = mockQuote(symbol, region);
  const r = seeded(symbol + "x");
  return {
    symbol,
    name: namesFor(region)[symbol] ?? symbol,
    exchange: region === "in" ? "NSE" : "NASDAQ",
    industry: "Sample industry",
    ipo: "1999-01-01",
    description:
      "This is placeholder text. Once the data keys are configured, this section shows the company's real profile and history.",
    price: q.price,
    changePct: q.changePct,
    marketCap: q.price * (1e8 + r() * 5e9),
    peRatio: +(10 + r() * 50).toFixed(1),
    cash: 1e9 + r() * 6e10,
    cashAsOf: "latest filing",
    fundamentals: mockFundamentals(symbol, region),
    ...(region === "us" && {
      nextEarnings: { date: new Date(Date.now() + 38 * 86400_000).toISOString().slice(0, 10), epsEstimate: +(r() * 5).toFixed(2) },
      ratingNow: { label: "Buy" as const, score: 0.9, analysts: 40 },
      rating3mAgo: { label: "Hold" as const, score: 0.4, analysts: 38 },
      epsTTM: +(q.price / (18 + r() * 20)).toFixed(2),
      peHistory: [24, 28, 31, 22, 26].map((v) => v + Math.round(r() * 6)),
      debtToEquity: +(r() * 2.5).toFixed(2),
      avgVolume10d: 30 + r() * 20,
      avgVolume3m: 35,
      earningsHistory: [0, 1, 2, 3].map((i) => ({ period: `2026-0${9 - i * 3}-30`, actual: 1 + r(), estimate: 1.2 })),
    }),
    history: mockHistory(symbol, q.price),
    news: [
      { headline: `${symbol} sample headline: quarterly results beat estimates`, source: "Sample", url: "#", datetime: Date.now() / 1000 },
      { headline: `${symbol} sample headline: analysts update price targets`, source: "Sample", url: "#", datetime: Date.now() / 1000 - 86400 },
    ],
  };
}

export function mockOutlook(c: CompanyDetail): Outlook {
  return {
    stance: c.changePct >= 1 ? "bullish" : c.changePct <= -1 ? "bearish" : "neutral",
    signal: c.changePct >= 1 ? "buy" : c.changePct <= -1 ? "sell" : "hold",
    signalReason: "Sample signal based on today's move only.",
    confidence: "low",
    range6m: { low: +(c.price * 0.9).toFixed(2), high: +(c.price * 1.15).toFixed(2) },
    range12m: { low: +(c.price * 0.85).toFixed(2), high: +(c.price * 1.3).toFixed(2) },
    summary:
      "Sample outlook. With an Anthropic API key configured, this is written from the company's and category's recent news.",
    drivers: ["Sample driver: demand trend in the category", "Sample driver: margin expansion"],
    risks: ["Sample risk: valuation", "Sample risk: macro and interest rates"],
    generatedAt: new Date().toISOString(),
  };
}
