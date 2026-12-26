import { diagnose } from "./_lib/financials.js";
import { regionParam } from "./_lib/util.js";

export const maxDuration = 60;

// GET /api/status            -> which API keys this deployment can see (never the keys themselves)
// GET /api/status?check=NVDA -> also tries each data source for that stock and reports what worked
export async function GET(req: Request) {
  const has = (k: string) => Boolean(process.env[k]);
  const check = new URL(req.url).searchParams.get("check")?.toUpperCase();
  const sources = check && /^[A-Z0-9.&-]{1,20}$/.test(check) ? await diagnose(check, regionParam(req)) : undefined;
  return Response.json(
    {
      ok: true,
      keys: {
        FINNHUB_API_KEY: has("FINNHUB_API_KEY"),
        FMP_API_KEY: has("FMP_API_KEY"),
        TIINGO_API_KEY: has("TIINGO_API_KEY"),
        ANTHROPIC_API_KEY: has("ANTHROPIC_API_KEY"),
        UPSTOX_ACCESS_TOKEN: has("UPSTOX_ACCESS_TOKEN"),
      },
      ...(sources && { check, sources }),
    },
    { headers: { "cache-control": "no-store" } },
  );
}
