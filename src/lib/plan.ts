import { buyZone } from "./buyPrice";
import type { PricePoint } from "./types";

/**
 * Levels for a hold of about 3 months, worked out from the 1-year price history the
 * page already loads. No AI and no extra data. Levels to consider, never advice.
 */
export interface Entry {
  label: string;
  /** Price to buy at, or null for "on a close above". */
  entry: number;
  gainPct: number | null;
  lossPct: number;
  /** Possible gain divided by possible loss. */
  ratio: number | null;
  note: string;
}

export interface Plan {
  ma50: number;
  ma200: number | null;
  /** % change over the last 3 and 6 months. */
  ret3m: number | null;
  ret6m: number | null;
  /** Lowest close of the last 3 months: falls have stalled here recently. */
  support: number;
  /** Stop-loss just under the support. */
  stop: number;
  /** Exit target (resistance): the 3-month high, 200-day average or 1-year high, whichever is the first clear level above. Null when the stock is at its high. */
  exit: number | null;
  exitWhy: string;
  entries: Entry[];
  /** Price to watch for "wait for strength": the exit level. */
  breakout: number | null;
}

const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** % change over roughly n trading days, or null if the history is shorter. */
export function change(closes: number[], days: number): number | null {
  if (closes.length <= days) return null;
  return (closes[closes.length - 1] / closes[closes.length - 1 - days] - 1) * 100;
}

export function threeMonthPlan(history: PricePoint[], price: number): Plan | null {
  const closes = history.map((p) => p.close).filter((n) => Number.isFinite(n) && n > 0);
  if (closes.length < 60 || !(price > 0)) return null;

  const ma50 = avg(closes.slice(-50));
  const ma200 = closes.length >= 200 ? avg(closes.slice(-200)) : null;
  const support = Math.min(...closes.slice(-63));
  const high1y = Math.max(...closes);
  const high3m = Math.max(...closes.slice(-63));
  const stop = Math.min(support, price) * 0.99;

  // First clear level at least 3% above today's price.
  const above = [
    { p: high3m, why: "the 3-month high" },
    ...(ma200 ? [{ p: ma200, why: "the 200-day average" }] : []),
    { p: high1y, why: "the 1-year high" },
  ]
    .filter((l) => l.p > price * 1.03)
    .sort((a, b) => a.p - b.p)[0];
  const exit = above?.p ?? null;

  const entry = (label: string, at: number, note: string): Entry => {
    const gainPct = exit ? (exit / at - 1) * 100 : null;
    const lossPct = (1 - stop / at) * 100;
    return { label, entry: at, gainPct, lossPct, ratio: gainPct != null && lossPct > 0 ? gainPct / lossPct : null, note };
  };

  const entries: Entry[] = [entry("Buy now", price, "In right away.")];
  const dip = buyZone(history, price);
  if (dip && dip.status === "wait" && dip.target > stop * 1.02) {
    entries.push(entry("Wait for a dip", dip.target, "Better ratio, but it may never get there."));
  }

  return {
    ma50,
    ma200,
    ret3m: change(closes, 63),
    ret6m: change(closes, 126),
    support,
    stop,
    exit,
    exitWhy: above ? above.why : "It is near its 1-year high, so there is no clear level overhead.",
    entries,
    breakout: exit,
  };
}
