import { mockCompany, mockFundamentals, mockOutlook, mockQuote, mockTop } from "./mock";
import { getRegion } from "./region";
import { getSectors } from "./sectors";
import { buyLevel, type BuyLevel } from "./buyPrice";
import type { CategoryTop, CompanyDetail, Fundamentals, Outlook, PricePoint, Quote } from "./types";

export interface Result<T> {
  data: T;
  sample: boolean;
}

// Request tracking for the progress bar: how many API calls started and finished in the current burst.
let started = 0;
let finished = 0;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
export const progress = {
  get: () => ({ started, finished }),
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

async function getJson<T>(url: string): Promise<T> {
  started++;
  notify();
  try {
    return await getJsonRaw<T>(url);
  } finally {
    finished++;
    if (finished >= started) {
      // burst done: reset after the bar has animated to 100%
      setTimeout(() => {
        if (finished >= started) {
          started = finished = 0;
          notify();
        }
      }, 400);
    }
    notify();
  }
}

async function getJsonRaw<T>(url: string): Promise<T> {
  const sep = url.includes("?") ? "&" : "?";
  const res = await fetch(getRegion() === "in" ? `${url}${sep}region=in` : url, {
    signal: AbortSignal.timeout(45_000),
  });
  if (!res.ok || !res.headers.get("content-type")?.includes("json")) {
    throw new Error(`${url} -> ${res.status}`);
  }
  return res.json() as Promise<T>;
}

// Live API first; if the backend isn't deployed or keys are missing, fall back to sample data.
async function withFallback<T>(live: () => Promise<T>, sample: () => T): Promise<Result<T>> {
  try {
    return { data: await live(), sample: false };
  } catch {
    return { data: sample(), sample: true };
  }
}

export const fetchTop = () => {
  const ids = getSectors();
  return withFallback(
    () => getJson<CategoryTop[]>(`/api/top?cats=${ids.join(",")}`),
    () => mockTop(getRegion()).filter((c) => ids.includes(c.id)),
  );
};

export const fetchCompany = (symbol: string) =>
  withFallback(
    () => getJson<CompanyDetail>(`/api/company?symbol=${encodeURIComponent(symbol)}`),
    () => mockCompany(symbol, getRegion()),
  );

export const fetchOutlook = (symbol: string, category?: string) =>
  withFallback(
    () =>
      getJson<Outlook>(
        `/api/outlook?symbol=${encodeURIComponent(symbol)}${category ? `&category=${encodeURIComponent(category)}` : ""}`,
      ),
    () => mockOutlook(mockCompany(symbol, getRegion())),
  );

export const fetchQuotes = (symbols: string[]) =>
  withFallback(
    () => getJson<Quote[]>(`/api/quotes?symbols=${symbols.map(encodeURIComponent).join(",")}`),
    () => symbols.map((s) => mockQuote(s, getRegion())),
  );

/** 3-year figures, one request per stock so each is cached on its own. */
export const fetchFundamental = (symbol: string) =>
  withFallback(
    () => getJson<Fundamentals | null>(`/api/fundamentals?symbol=${encodeURIComponent(symbol)}`),
    () => mockFundamentals(symbol, getRegion()),
  );

/** 1-year daily closes, loaded separately so the company page shows before the chart is ready. */
export const fetchHistory = (symbol: string) =>
  withFallback(
    () => getJson<PricePoint[]>(`/api/history?symbol=${encodeURIComponent(symbol)}`),
    () => mockCompany(symbol, getRegion()).history,
  );

/** Suggested buy price per stock for the lists, worked out on the server from cached 1-year prices. */
export const fetchBuyPrices = (symbols: string[]) =>
  withFallback(
    () => getJson<Record<string, BuyLevel>>(`/api/buyprices?symbols=${symbols.map(encodeURIComponent).join(",")}`),
    () =>
      Object.fromEntries(
        symbols.flatMap((s) => {
          const l = buyLevel(mockCompany(s, getRegion()).history);
          return l ? [[s, l]] : [];
        }),
      ),
  );
