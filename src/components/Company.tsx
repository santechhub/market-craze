import { useEffect, useMemo, useState } from "react";
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fetchCompany, fetchFundamental, fetchHistory, fetchOutlook } from "../lib/api";
import { categoriesFor, categoryOf } from "../lib/categories";
import { useRegion } from "../lib/region";
import { big, pct, usd } from "../lib/format";
import { longSummary, money, pctText } from "../lib/score";
import type { CompanyDetail, Fundamentals, Outlook, PricePoint } from "../lib/types";
import { useWatchlist, watchlist } from "../lib/watchlist";
import { buyZone } from "../lib/buyPrice";
import { change, threeMonthPlan } from "../lib/plan";
import { fedDecisionsWithin, peTarget, SECTOR_FUND } from "../lib/valuation";
import { openInRobinhood, robinhoodWebUrl } from "../lib/robinhood";
import SampleBanner from "./SampleBanner";
import SignalChip from "./SignalChip";

const RANGES = [
  { label: "1M", days: 30 },
  { label: "3M", days: 91 },
  { label: "6M", days: 182 },
  { label: "1Y", days: 366 },
];

export default function Company({ symbol, categoryId }: { symbol: string; categoryId?: string }) {
  const [c, setC] = useState<CompanyDetail | null>(null);
  const [o, setO] = useState<Outlook | null>(null);
  const [history, setHistory] = useState<PricePoint[] | null>(null);
  const [bench, setBench] = useState<PricePoint[] | null>(null);
  const [sectorHist, setSectorHist] = useState<PricePoint[] | null>(null);
  const [fin, setFin] = useState<Fundamentals | null>(null);
  const [sample, setSample] = useState(false);
  const [range, setRange] = useState(366);
  const [showFull, setShowFull] = useState(false);

  const list = useWatchlist();
  const watched = list.includes(symbol);
  const region = useRegion();
  const category = categoriesFor(region).find((x) => x.id === categoryId) ?? categoryOf(symbol, region);

  useEffect(() => {
    let alive = true;
    setC(null);
    setO(null);
    setHistory(null);
    setFin(null);
    fetchFundamental(symbol).then((r) => alive && setFin(r.data));
    // Chart data comes separately so the rest of the page doesn't wait for it.
    fetchHistory(symbol).then((r) => alive && setHistory(r.data));
    // S&P 500 fund for "doing better or worse than the market" (US only; cached 6h on the server).
    setBench(null);
    if (region === "us" && symbol !== "SPY") fetchHistory("SPY").then((r) => alive && setBench(r.data));
    // Sector fund for "better or worse than its sector" (US only).
    setSectorHist(null);
    const fund = region === "us" ? SECTOR_FUND[category?.id ?? ""] : undefined;
    if (fund && fund.symbol !== symbol) fetchHistory(fund.symbol).then((r) => alive && setSectorHist(r.data));
    fetchCompany(symbol).then((r) => {
      if (!alive) return;
      setC(r.data);
      setSample(r.sample);
      fetchOutlook(symbol, category?.name).then((ro) => alive && setO(ro.data));
    });
    return () => {
      alive = false;
    };
  }, [symbol, category?.name, region]);

  // Older API responses (or the sample data) may still carry the history inline.
  const hist = history ?? (c?.history?.length ? c.history : null);
  const series = useMemo(() => {
    if (!hist) return [];
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - range);
    const iso = cutoff.toISOString().slice(0, 10);
    return hist.filter((p) => p.date >= iso);
  }, [hist, range]);

  const rangeChange = series.length > 1 ? (series[series.length - 1].close / series[0].close - 1) * 100 : 0;
  const up = rangeChange >= 0;

  return (
    <main className="page">
      <header className="top-bar">
        <a
          className="icon-btn"
          href="#/"
          aria-label="Back"
          onClick={(e) => {
            if (window.history.length > 1) {
              e.preventDefault();
              window.history.back();
            }
          }}
        >
          ‹
        </a>
        <div className="grow">
          <h1 className="ellipsis">{c?.name ?? symbol}</h1>
          <p className="muted small">
            {symbol}
            {c?.exchange && ` · ${c.exchange}`}
            {category && ` · ${category.name}`}
          </p>
        </div>
        {c?.logo && <img className="logo" src={c.logo} alt="" />}
        <button
          className={`icon-btn star ${watched ? "on" : ""}`}
          onClick={() => watchlist.toggle(symbol)}
          aria-label={watched ? "Remove from watchlist" : "Add to watchlist"}
          aria-pressed={watched}
        >
          {watched ? "★" : "☆"}
        </button>
      </header>

      {sample && <SampleBanner />}

      {!c ? (
        <p className="muted center">Loading {symbol}…</p>
      ) : (
        <>
          <section className="card">
            <div className="price-line">
              <span className="big-price">{usd(c.price)}</span>
              <span className={`chip ${c.changePct >= 0 ? "up" : "down"}`}>{pct(c.changePct)} today</span>
            </div>
            {region === "us" && (
              <a
                className="rh-btn"
                href={robinhoodWebUrl(symbol)}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => openInRobinhood(symbol, e)}
              >
                Trade {symbol} on Robinhood ↗
              </a>
            )}
            {series.length > 1 && (
              <p className={`small ${up ? "up-text" : "down-text"}`}>
                {pct(rangeChange)} over {RANGES.find((r) => r.days === range)?.label}
              </p>
            )}
            <div className="chart">
              {!hist ? (
                <p className="muted small chart-empty">Loading chart…</p>
              ) : series.length < 2 ? (
                <p className="muted small chart-empty">
                  The price history for {symbol} didn't load. Reopen the page to try again.
                </p>
              ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={series} margin={{ top: 8, right: 0, left: 0, bottom: 0 }}>
                  <defs>
                    <linearGradient id="fill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={up ? "var(--up)" : "var(--down)"} stopOpacity={0.3} />
                      <stop offset="100%" stopColor={up ? "var(--up)" : "var(--down)"} stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <XAxis dataKey="date" hide />
                  <YAxis domain={["auto", "auto"]} hide />
                  <Tooltip
                    formatter={(v) => [usd(Number(v)), "Close"]}
                    labelFormatter={(l) => new Date(String(l)).toLocaleDateString()}
                    contentStyle={{ background: "var(--card)", border: "1px solid var(--line)", borderRadius: 8 }}
                  />
                  <Area
                    type="monotone"
                    dataKey="close"
                    stroke={up ? "var(--up)" : "var(--down)"}
                    strokeWidth={2}
                    fill="url(#fill)"
                    dot={false}
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
              )}
            </div>
            <div className="seg" role="tablist">
              {RANGES.map((r) => (
                <button key={r.label} className={r.days === range ? "on" : ""} onClick={() => setRange(r.days)}>
                  {r.label}
                </button>
              ))}
            </div>
          </section>

          <section className="stats">
            <Stat
              label="P/E ratio (TTM)"
              value={c.peRatio != null ? c.peRatio.toFixed(1) : "—"}
              hint={c.peRatio == null && region === "in" ? "not on free plan" : undefined}
            />
            <Stat label="Cash reserves" value={big(c.cash)} hint={c.cashAsOf} />
            <Stat
              label="Market cap"
              value={big(c.marketCap)}
              hint={c.marketCap == null && region === "in" ? "not on free plan" : undefined}
            />
            <Stat label="1Y range" value={rangeText(hist ?? [])} />
          </section>

          {hist && <BuyPriceCard
              history={hist}
              price={c.price}
              c={c}
              bench={bench}
              sector={region === "us" && sectorHist ? { hist: sectorHist, name: SECTOR_FUND[category?.id ?? ""]?.name ?? "sector" } : null}
              categoryId={category?.id}
            />}

          {(fin ?? c.fundamentals) && <FundamentalsCard f={(fin ?? c.fundamentals)!} />}

          <section className="card">
            <h2>6–12 month outlook</h2>
            {!o ? (
              <p className="muted">Reading the latest news…</p>
            ) : (
              <OutlookView o={o} price={c.price} />
            )}
          </section>

          <section className="card">
            <h2>About {c.name}</h2>
            <p className="muted small">
              {[c.industry, c.ipo && `Public since ${c.ipo.slice(0, 4)}`].filter(Boolean).join(" · ")}
            </p>
            <p className={showFull ? "" : "clamp"}>{c.description}</p>
            {c.description.length > 280 && (
              <button className="link" onClick={() => setShowFull(!showFull)}>
                {showFull ? "Show less" : "Read more"}
              </button>
            )}
            {c.website && (
              <p className="small">
                <a href={c.website} target="_blank" rel="noreferrer">
                  {c.website.replace(/^https?:\/\//, "")}
                </a>
              </p>
            )}
          </section>

          {c.news.length > 0 && (
            <section className="card">
              <h2>Latest news</h2>
              <ul className="news">
                {c.news.slice(0, 8).map((n) => (
                  <li key={n.url + n.headline}>
                    <a href={n.url} target="_blank" rel="noreferrer">
                      {n.headline}
                    </a>
                    <span className="muted small">
                      {n.source} · {new Date(n.datetime * 1000).toLocaleDateString()}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </main>
  );
}

function rangeText(history: PricePoint[]) {
  if (!history.length) return "—";
  const closes = history.map((p) => p.close);
  return `${usd(Math.min(...closes))} – ${usd(Math.max(...closes))}`;
}

function BuyPriceCard({
  history,
  price,
  c,
  bench,
  sector,
  categoryId,
}: {
  history: PricePoint[];
  price: number;
  c: CompanyDetail;
  bench: PricePoint[] | null;
  sector: { hist: PricePoint[]; name: string } | null;
  categoryId?: string;
}) {
  const z = useMemo(() => buyZone(history, price), [history, price]);
  const plan = useMemo(() => threeMonthPlan(history, price), [history, price]);
  if (!z || !plan) return null;
  const benchCloses = bench?.map((p) => p.close) ?? [];
  const idx3 = change(benchCloses, 63);
  const idx6 = change(benchCloses, 126);
  const days = c.nextEarnings ? Math.round((Date.parse(c.nextEarnings.date) - Date.now()) / 86400_000) : null;
  const ratio = (r: number | null) => (r == null ? "—" : `${r.toFixed(1)} : 1`);
  const pe = peTarget(c, price, categoryId);
  const sectorCloses = sector?.hist.map((p) => p.close) ?? [];
  const sec3 = change(sectorCloses, 63);
  const sec6 = change(sectorCloses, 126);
  const closes = history.map((p) => p.close);
  const month = change(closes, 21);
  const volRatio = c.avgVolume10d && c.avgVolume3m ? c.avgVolume10d / c.avgVolume3m : null;
  const beats = c.earningsHistory?.filter((e) => e.actual >= e.estimate).length ?? 0;
  const peNow = c.peRatio;
  const peHist = (c.peHistory ?? []).filter((v) => v > 0);
  const peMedian = peHist.length >= 3 ? [...peHist].sort((a, b) => a - b)[Math.floor(peHist.length / 2)] : null;
  const fed = fedDecisionsWithin(92);
  const fmtDate = (d: string) =>
    new Date(d + "T12:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

  return (
    <section className="card">
      <h2>Suggested buy price</h2>
      <div className="price-line">
        <span className="big-price">{usd(z.target)}</span>
        <span className={`chip ${z.status === "now" ? "up" : "neutral"}`}>
          {z.status === "now" ? "In buy zone now" : `${z.belowPct.toFixed(1)}% below today`}
        </span>
      </div>
      <p className="small">
        Buy zone {usd(z.low)} – {usd(z.high)}
      </p>
      <p className="small muted">Price-level method: {z.reason}</p>

      <h3>P/E method</h3>
      {pe.ok ? (
        <>
          <div className="price-line">
            <span className="mid-price">Target {usd(pe.target)}</span>
            <span className={`chip ${pe.rating === "Buy" ? "up" : pe.rating === "Sell" ? "down" : "neutral"}`}>
              {pe.rating} · {pct(pe.upsidePct)}
            </span>
          </div>
          <p className="small">Buy below {usd(pe.buyBelow)} (15% under the target, as a margin of safety)</p>
          <p className="small muted">
            Earnings per share over the last 12 months ({usd(pe.eps)}) × its typical P/E of {pe.fairPe.toFixed(1)} (the
            median of its last {pe.years} year-end P/Es). Forecasts of next year's earnings aren't on the free data plan.
            Buy means over 15% upside, Hold 0 to 15%, Sell below 0. The two methods can disagree: the P/E price says
            what the earnings may be worth, the price-level one says where the stock has recently found buyers.
          </p>
        </>
      ) : (
        <p className="small muted">{pe.reason}</p>
      )}

      <h3>For a 3-month hold</h3>
      <ul className="plan-facts small">
        <li>
          <span className="muted">Trend</span>
          {trendText(price, plan.ma50, plan.ma200)}
        </li>
        {plan.ret3m != null && (
          <li>
            <span className="muted">Vs market</span>
            3 months {pct(plan.ret3m)}
            {idx3 != null && ` (S&P 500 ${pct(idx3)})`}
            {plan.ret6m != null && <> · 6 months {pct(plan.ret6m)}{idx6 != null && ` (S&P 500 ${pct(idx6)})`}</>}
            {idx3 != null && (plan.ret3m >= idx3 ? ": doing better than the market" : ": doing worse than the market")}
          </li>
        )}
        {plan.ret3m != null && sector && sec3 != null && (
          <li>
            <span className="muted">Vs sector</span>
            3 months {pct(plan.ret3m)} ({sector.name} {pct(sec3)})
            {plan.ret6m != null && sec6 != null && ` · 6 months ${pct(plan.ret6m)} (${pct(sec6)})`}
            {plan.ret3m >= sec3 ? ": doing better than its sector" : ": doing worse than its sector"}
          </li>
        )}
        <li>
          <span className="muted">Support and resistance</span>
          Support {usd(plan.support)} (3-month low) ·{" "}
          {plan.exit != null ? `resistance ${usd(plan.exit)} (${plan.exitWhy})` : "no clear resistance: near its 1-year high"}
        </li>
        {volRatio != null && month != null && (
          <li>
            <span className="muted">Volume</span>
            Last 10 days {volRatio >= 1 ? `${((volRatio - 1) * 100).toFixed(0)}% above` : `${((1 - volRatio) * 100).toFixed(0)}% below`}{" "}
            its 3-month average, price {pct(month)} over the month
            {volRatio >= 1.2 ? ": the move has broad participation" : volRatio <= 0.8 ? ": light trading, a weaker signal" : ""}
          </li>
        )}
        {c.nextEarnings && days != null && (
          <li>
            <span className="muted">Next earnings</span>
            {new Date(c.nextEarnings.date + "T12:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}
            {` (in ${days} days${days <= 92 ? ", inside a 3-month hold" : ""})`}
            {c.nextEarnings.epsEstimate != null && ` · expected EPS ${usd(c.nextEarnings.epsEstimate)}`}
          </li>
        )}
        {c.earningsHistory && c.earningsHistory.length > 0 && (
          <li>
            <span className="muted">Earnings record</span>
            Beat estimates in {beats} of the last {c.earningsHistory.length} quarters
          </li>
        )}
        {c.ratingNow && (
          <li>
            <span className="muted">Analysts</span>
            {c.ratingNow.label} ({c.ratingNow.analysts})
            {c.rating3mAgo &&
              (c.ratingNow.score > c.rating3mAgo.score + 0.05
                ? `, more positive than 3 months ago (${c.rating3mAgo.label})`
                : c.ratingNow.score < c.rating3mAgo.score - 0.05
                  ? `, less positive than 3 months ago (${c.rating3mAgo.label})`
                  : ", about the same as 3 months ago")}
          </li>
        )}
        {c.analystTarget && (
          <li>
            <span className="muted">12-month target</span>
            Average {usd(c.analystTarget.mean)}
            {c.analystTarget.low != null && c.analystTarget.high != null &&
              ` (range ${usd(c.analystTarget.low)} – ${usd(c.analystTarget.high)})`}
            . This looks a year ahead, not 3 months.
          </li>
        )}
        {(peNow != null || c.debtToEquity != null) && (
          <li>
            <span className="muted">Valuation and debt</span>
            {peNow != null && peNow > 0 && `P/E ${peNow.toFixed(1)}`}
            {peNow != null && peNow > 0 && peMedian != null &&
              (peNow > peMedian * 1.25
                ? ` vs ${peMedian.toFixed(1)} usually: expensive for this company`
                : peNow < peMedian * 0.8
                  ? ` vs ${peMedian.toFixed(1)} usually: cheap for this company`
                  : ` vs ${peMedian.toFixed(1)} usually: about normal`)}
            {peNow != null && peNow > 0 && c.debtToEquity != null && " · "}
            {c.debtToEquity != null &&
              `debt is ${c.debtToEquity.toFixed(2)}× equity${c.debtToEquity > 2 ? ": heavily indebted" : c.debtToEquity < 0.5 ? ": low debt" : ""}`}
          </li>
        )}
        {(fed.length > 0 || (c.nextEarnings && days != null && days <= 92)) && (
          <li>
            <span className="muted">Upcoming events (next 3 months)</span>
            {[
              ...(c.nextEarnings && days != null && days <= 92 ? [`Earnings ${fmtDate(c.nextEarnings.date)}`] : []),
              ...fed.map((d) => `Fed rate decision ${fmtDate(d)}`),
            ].join(" · ")}
          </li>
        )}
      </ul>

      <table className="fin-table">
        <thead>
          <tr>
            <th>Approach</th>
            <th>Entry</th>
            <th>Gain</th>
            <th>Loss</th>
            <th>Reward : risk</th>
          </tr>
        </thead>
        <tbody>
          {plan.entries.map((e) => (
            <tr key={e.label}>
              <td>{e.label}</td>
              <td>{usd(e.entry)}</td>
              <td>{e.gainPct != null ? `${e.gainPct.toFixed(1)}%` : "—"}</td>
              <td>{e.lossPct.toFixed(1)}%</td>
              <td>{ratio(e.ratio)}</td>
            </tr>
          ))}
          {plan.breakout != null && (
            <tr>
              <td>Wait for strength</td>
              <td colSpan={4} className="muted">
                a close above {usd(plan.breakout)}; needs a higher exit target
              </td>
            </tr>
          )}
        </tbody>
      </table>
      <p className="small muted">
        {plan.exit != null ? `Exit target ${usd(plan.exit)}, ${plan.exitWhy}. ` : `${plan.exitWhy} `}
        Stop-loss {usd(plan.stop)}, just under the 3-month low of {usd(plan.support)}. A stop-loss doesn't guarantee
        that price: a stock can open far lower after bad news. You can also split the purchase, for example half now and
        half after the earnings report.
      </p>
      <p className="disclaimer">
        Levels worked out from past prices, for information only. They don't predict where the stock will go. Not
        financial advice.
      </p>
    </section>
  );
}

function trendText(price: number, ma50: number, ma200: number | null) {
  const vs = (ma: number) => (price >= ma ? "above" : "below");
  const cap = (t: string) => t[0].toUpperCase() + t.slice(1);
  if (ma200 == null) return `${cap(vs(ma50))} its 50-day average (${usd(ma50)})`;
  const both = price >= ma50 && price >= ma200;
  const neither = price < ma50 && price < ma200;
  return `${cap(vs(ma50))} its 50-day average (${usd(ma50)}) and ${vs(ma200)} its 200-day (${usd(ma200)})${
    both ? ": uptrend" : neither ? ": downtrend" : price < ma200 ? ": longer trend still weak" : ": short-term dip in a longer uptrend"
  }`;
}

function FundamentalsCard({ f }: { f: Fundamentals }) {
  return (
    <section className="card">
      <h2>Sales &amp; operating profit</h2>
      <p className="muted small">
        Last {f.years.length} fiscal years{f.currency !== "USD" && f.currency !== "INR" ? `, in ${f.currency}` : ""}
        {f.approx && " · estimated from per-share figures"}
      </p>
      <table className="fin-table">
        <thead>
          <tr>
            <th>Year</th>
            <th>Sales</th>
            <th>Op. profit</th>
            <th>Margin</th>
          </tr>
        </thead>
        <tbody>
          {f.years.map((y) => (
            <tr key={y.end}>
              <td>FY{y.end.slice(0, 4)}</td>
              <td>{money(y.revenue, f.currency)}</td>
              <td className={y.operatingIncome != null && y.operatingIncome < 0 ? "down-text" : ""}>
                {money(y.operatingIncome, f.currency)}
              </td>
              <td>{y.operatingIncome != null ? pctText((y.operatingIncome / y.revenue) * 100) : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="fin-summary">{longSummary(f)}</p>
    </section>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="stat">
      <span className="muted small">{label}</span>
      <strong>{value}</strong>
      {hint && <span className="muted tiny">{hint}</span>}
    </div>
  );
}

function OutlookView({ o, price }: { o: Outlook; price: number }) {
  const mid = (r: { low: number; high: number }) => ((r.low + r.high) / 2 / price - 1) * 100;
  return (
    <div className="outlook">
      <div className="price-line">
        <span className={`pill ${o.stance}`}>{o.stance}</span>
        <SignalChip signal={o.signal} />
        <span className="muted small">{o.confidence} confidence</span>
      </div>
      <p className="small muted">{o.signalReason}</p>
      <div className="ranges">
        <div>
          <span className="muted small">6 months</span>
          <strong>
            {usd(o.range6m.low)} – {usd(o.range6m.high)}
          </strong>
          <span className="muted tiny">midpoint {pct(mid(o.range6m))}</span>
        </div>
        <div>
          <span className="muted small">12 months</span>
          <strong>
            {usd(o.range12m.low)} – {usd(o.range12m.high)}
          </strong>
          <span className="muted tiny">midpoint {pct(mid(o.range12m))}</span>
        </div>
      </div>
      <p>{o.summary}</p>
      <div className="two-col">
        <div>
          <h3>Drivers</h3>
          <ul>
            {o.drivers.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
        </div>
        <div>
          <h3>Risks</h3>
          <ul>
            {o.risks.map((d) => (
              <li key={d}>{d}</li>
            ))}
          </ul>
        </div>
      </div>
      <p className="disclaimer">
        AI-generated estimate from recent news, for information only. Not financial advice. Prices can move outside
        these ranges.
      </p>
    </div>
  );
}
