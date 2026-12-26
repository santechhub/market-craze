import type { PricePoint } from "./types.js";

/**
 * A suggested buy price worked out from the price history the page already
 * loads: no extra data calls and no AI. It looks for the nearest price below
 * today's where the stock has found buyers before (its 50-day average,
 * 200-day average or 3-month low) and sets a zone around it one typical
 * day's move wide. An estimate for information only, never advice.
 */
export interface BuyZone {
  /** The suggested price to place a buy at. */
  target: number;
  low: number;
  high: number;
  /** Today's price counts as in the zone at or under this. */
  ceiling: number;
  /** "now": today's price is already inside the zone. "wait": it is above. */
  status: "now" | "wait";
  /** How far below today's price the target is, in % (0 when in the zone). */
  belowPct: number;
  /** Plain-language reason for the level chosen. */
  reason: string;
}

const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

export function buyZone(history: PricePoint[], price: number): BuyZone | null {
  const closes = history.map((p) => p.close).filter((n) => Number.isFinite(n) && n > 0);
  if (closes.length < 60 || !(price > 0)) return null;

  // A typical one-day move: the average absolute daily change over the last 20 sessions.
  const recent = closes.slice(-21);
  const dayMove = avg(recent.slice(1).map((c, i) => Math.abs(c / recent[i] - 1))) * price;

  const ma50 = avg(closes.slice(-50));
  const ma200 = closes.length >= 200 ? avg(closes.slice(-200)) : null;
  const low3m = Math.min(...closes.slice(-63));

  const levels: { price: number; why: string }[] = [
    { price: ma50, why: "its 50-day average price" },
    ...(ma200 ? [{ price: ma200, why: "its 200-day average price" }] : []),
    { price: low3m, why: "its lowest close of the last 3 months" },
  ];

  // Nearest level below today's price that is at least half a day's move away.
  const below = levels.filter((l) => l.price < price - dayMove / 2).sort((a, b) => b.price - a.price);

  let target: number;
  let reason: string;
  if (below.length) {
    target = below[0].price;
    reason = `Near ${below[0].why}, a level where buyers have stepped in before.`;
  } else {
    // Trading at or under every level: it is falling, so leave room for a few more weak days.
    target = price - 2 * dayMove;
    reason =
      "It is trading at or below its recent averages and 3-month low, so this allows for about two more down days before buying.";
  }

  const low = target - dayMove;
  const high = Math.min(price, target + dayMove);
  const ceiling = target + dayMove;
  const now = price <= ceiling;
  return {
    target,
    low,
    high,
    ceiling,
    status: now ? "now" : "wait",
    belowPct: now ? 0 : (1 - target / price) * 100,
    reason,
  };
}

/** The compact form the stock lists get from /api/buyprices. */
export type BuyLevel = Pick<BuyZone, "target" | "ceiling">;

export function buyLevel(history: PricePoint[]): BuyLevel | null {
  const last = history[history.length - 1]?.close;
  const z = last ? buyZone(history, last) : null;
  return z && { target: Math.round(z.target * 100) / 100, ceiling: Math.round(z.ceiling * 100) / 100 };
}
