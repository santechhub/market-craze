import type { CompanyDetail } from "./types";

/**
 * P/E method: earnings per share over the last 12 months × the company's own typical P/E
 * (the median of its last 3 to 5 year-end P/Es). Free data has no forecast of next year's
 * earnings, so this uses the last 12 months. Not advice.
 */
export type PeResult =
  | {
      ok: true;
      eps: number;
      fairPe: number;
      years: number;
      target: number;
      buyBelow: number;
      upsidePct: number;
      rating: "Buy" | "Hold" | "Sell";
    }
  | { ok: false; reason: string };

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export function peTarget(c: CompanyDetail, price: number, categoryId?: string): PeResult {
  if (categoryId === "realestate" || /real estate|reit|bank/i.test(c.industry ?? "")) {
    return { ok: false, reason: "P/E doesn't suit property companies and banks; they are valued on cash flow or book value." };
  }
  const eps = c.epsTTM;
  if (eps == null) return { ok: false, reason: "Not enough data: earnings per share isn't available." };
  if (eps <= 0) return { ok: false, reason: "Not enough data: the company lost money over the last 12 months." };
  const pes = (c.peHistory ?? []).filter((v) => v > 0 && Number.isFinite(v));
  if (pes.length < 3) return { ok: false, reason: "Not enough data: fewer than 3 years of P/E history." };
  const fairPe = median(pes);
  const target = eps * fairPe;
  const upsidePct = (target / price - 1) * 100;
  return {
    ok: true,
    eps,
    fairPe,
    years: pes.length,
    target,
    buyBelow: target * 0.85,
    upsidePct,
    rating: upsidePct > 15 ? "Buy" : upsidePct >= 0 ? "Hold" : "Sell",
  };
}

/** Sector fund used for "doing better or worse than its sector" (US). */
export const SECTOR_FUND: Record<string, { symbol: string; name: string }> = {
  ai: { symbol: "XLK", name: "tech fund XLK" },
  datacenter: { symbol: "XLK", name: "tech fund XLK" },
  it: { symbol: "XLK", name: "tech fund XLK" },
  energy: { symbol: "XLE", name: "energy fund XLE" },
  cyber: { symbol: "CIBR", name: "cybersecurity fund CIBR" },
  defense: { symbol: "ITA", name: "aerospace & defense fund ITA" },
  realestate: { symbol: "XLRE", name: "real estate fund XLRE" },
  ecommerce: { symbol: "XLY", name: "consumer fund XLY" },
  gaming: { symbol: "XLC", name: "communication fund XLC" },
};

/**
 * Federal Reserve rate decisions (second day of each meeting), from the revised 2027 schedule
 * the Fed published on November 12, 2026. The October 26-27, 2027 meeting is a strategy
 * meeting with no rate decision, so it is left out. Update this list each year.
 */
const FED_DECISIONS = [
  "2027-01-27",
  "2027-03-17",
  "2027-04-28",
  "2027-06-09",
  "2027-07-28",
  "2027-09-15",
  "2027-11-17",
  "2028-01-26",
];

export function fedDecisionsWithin(days: number, now = Date.now()): string[] {
  const end = now + days * 86400_000;
  return FED_DECISIONS.filter((d) => {
    const t = Date.parse(d + "T19:00:00Z");
    return t >= now && t <= end;
  });
}
