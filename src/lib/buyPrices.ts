import { fetchBuyPrices } from "./api";
import type { BuyLevel } from "./buyPrice";
import { getRegion } from "./region";

// Buy levels move once a day, so keep the ones we've found for the rest of the day.
const storeKey = () => `buy:${getRegion()}:${new Date().toISOString().slice(0, 10)}`;

function readStore(): Record<string, BuyLevel> {
  try {
    return JSON.parse(localStorage.getItem(storeKey()) ?? "{}");
  } catch {
    return {};
  }
}

function writeStore(levels: Record<string, BuyLevel>) {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k?.startsWith("buy:") && k !== storeKey()) localStorage.removeItem(k);
    }
    localStorage.setItem(storeKey(), JSON.stringify(levels));
  } catch {
    // storage full or blocked: the prices still show, they just aren't remembered
  }
}

/**
 * Loads suggested buy prices for a list. A stock whose price history was slow to come back
 * on the server is asked for again, by itself, a little later (after 20 seconds and again after another 75).
 * Returns a function that stops any pending retries.
 */
export function loadBuyPrices(symbols: string[], onUpdate: (levels: Record<string, BuyLevel>) => void) {
  let alive = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const found = readStore();
  if (Object.keys(found).length) onUpdate({ ...found });

  const attempt = async (tries: number) => {
    const missing = symbols.filter((s) => !found[s]);
    if (!missing.length || !alive) return;
    const r = await fetchBuyPrices(missing);
    if (!alive) return;
    Object.assign(found, r.data);
    onUpdate({ ...found });
    if (r.sample) return; // sample data: nothing to remember or retry
    writeStore(found);
    if (tries > 0 && symbols.some((s) => !found[s])) timer = setTimeout(() => attempt(tries - 1), tries === 2 ? 20_000 : 75_000);
  };
  attempt(2);

  return () => {
    alive = false;
    clearTimeout(timer);
  };
}
