import type { BuyLevel } from "../lib/buyPrice";
import { usd } from "../lib/format";

/** "Buy ≤ $X" under a list price, or "In buy zone" when today's price is already there. */
export default function BuyTag({ level, price }: { level?: BuyLevel; price?: number }) {
  if (!level || price == null) return null;
  return price <= level.ceiling ? (
    <span className="buy-tag in">In buy zone</span>
  ) : (
    <span className="buy-tag" title="Suggested buy price, from the last year of prices. Not financial advice.">
      Buy ≤ {usd(level.target)}
    </span>
  );
}
