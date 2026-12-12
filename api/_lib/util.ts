// Shared helpers for the serverless API (Vercel Functions, Web Request/Response style).

const memo = new Map<string, { at: number; value: unknown; ttl: number }>();

/**
 * In-memory cache per warm function instance. The CDN cache (Cache-Control) does the heavy lifting.
 * ttlMs can depend on the value, e.g. keep an empty answer only briefly.
 */
export async function cached<T>(key: string, ttlMs: number | ((v: T) => number), fn: () => Promise<T>): Promise<T> {
  const hit = memo.get(key) as { at: number; value: T; ttl: number } | undefined;
  if (hit && Date.now() - hit.at < hit.ttl) return hit.value;
  const value = await fn();
  memo.set(key, { at: Date.now(), value, ttl: typeof ttlMs === "function" ? ttlMs(value) : ttlMs });
  return value;
}

export function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new HttpError(503, `${name} is not configured`);
  return v;
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export class UpstreamError extends HttpError {
  constructor(
    public upstreamStatus: number,
    host: string,
  ) {
    super(502, `Upstream ${host} returned ${upstreamStatus}`);
  }
}

export async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new UpstreamError(res.status, new URL(url).host);
  return res.json() as Promise<T>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Finnhub free tier allows 60 calls/min and 30 calls/sec. Space calls out and retry on 429.
let nextSlot = 0;
async function finnhubSlot(gapMs: number) {
  const now = Date.now();
  const wait = Math.max(0, nextSlot - now);
  nextSlot = Math.max(now, nextSlot) + gapMs;
  if (wait) await sleep(wait);
}

export const FINNHUB = "https://finnhub.io/api/v1";
export const FMP = "https://financialmodelingprep.com/stable";

/** gapMs: spacing between calls. 80ms (~12/s) for small bursts; ~1050ms for big batches (stays under 60/min). */
export async function finnhub<T>(path: string, params: Record<string, string>, gapMs = 80): Promise<T> {
  const url = `${FINNHUB}${path}?${new URLSearchParams({ ...params, token: env("FINNHUB_API_KEY") })}`;
  for (let attempt = 0; ; attempt++) {
    await finnhubSlot(gapMs);
    try {
      return await getJson<T>(url);
    } catch (e) {
      if (e instanceof UpstreamError && e.upstreamStatus === 429 && attempt < 5) {
        await sleep([2000, 4000, 8000, 15000, 20000][attempt]); // waits out the per-minute window
        continue;
      }
      throw e;
    }
  }
}

export const fmp = <T>(path: string, params: Record<string, string>) =>
  getJson<T>(`${FMP}${path}?${new URLSearchParams({ ...params, apikey: env("FMP_API_KEY") })}`);

/** Yahoo Finance's public chart/fundamentals endpoints need a browser-like user agent. */
const YAHOO_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

export async function yahoo<T>(path: string, params: Record<string, string>): Promise<T> {
  let last: unknown;
  for (const host of ["query1.finance.yahoo.com", "query2.finance.yahoo.com"]) {
    try {
      const res = await fetch(`https://${host}${path}?${new URLSearchParams(params)}`, {
        headers: { accept: "application/json", "user-agent": YAHOO_UA },
        signal: AbortSignal.timeout(5_000), // never let a slow Yahoo response hold up a page
      });
      if (!res.ok) throw new UpstreamError(res.status, host);
      return (await res.json()) as T;
    } catch (e) {
      last = e;
    }
  }
  throw last;
}

/** Yahoo symbol: BRK.B -> BRK-B in the US, RELIANCE -> RELIANCE.NS in India. */
export const yahooSymbol = (symbol: string, region: "us" | "in") =>
  region === "in" ? `${symbol}.NS` : symbol.replace(/\./g, "-");

export function json(body: unknown, cacheSeconds: number) {
  return Response.json(body, {
    headers: {
      "cache-control": `public, s-maxage=${cacheSeconds}, stale-while-revalidate=${cacheSeconds * 4}`,
    },
  });
}

export function handle(fn: (req: Request) => Promise<Response>) {
  return async (req: Request) => {
    try {
      return await fn(req);
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      console.error(e);
      return Response.json({ error: e instanceof Error ? e.message : "error" }, { status });
    }
  };
}

export function symbolParam(req: Request) {
  const s = new URL(req.url).searchParams.get("symbol")?.toUpperCase() ?? "";
  if (!/^[A-Z0-9.&-]{1,20}$/.test(s)) throw new HttpError(400, "invalid symbol");
  return s;
}

/** Resolve with fallback if p takes longer than ms (p keeps running and fills its cache). */
export function within<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([p.catch(() => fallback), new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);
}

export const isoDaysAgo = (days: number) => new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);

/** Run async jobs with limited concurrency (Finnhub free tier: 60 calls/min). */
export async function pool<T, R>(items: T[], size: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (i < items.length) {
        const idx = i++;
        out[idx] = await fn(items[idx]);
      }
    }),
  );
  return out;
}

export const regionParam = (req: Request): "us" | "in" =>
  new URL(req.url).searchParams.get("region") === "in" ? "in" : "us";
