import { useEffect, useRef, useState } from "react";
import { fetchTop } from "../lib/api";
import { loadBuyPrices } from "../lib/buyPrices";
import type { BuyLevel } from "../lib/buyPrice";
import BuyTag from "./BuyTag";
import { pct, usd } from "../lib/format";
import { shortSummary } from "../lib/score";
import type { CategoryTop, Quote } from "../lib/types";
import { setRegion, useRegion } from "../lib/region";
import { useWatchlist } from "../lib/watchlist";
import { toggleSector, useSectors } from "../lib/sectors";
import { categoriesFor } from "../lib/categories";
import InstallButton from "./InstallButton";
import SampleBanner from "./SampleBanner";
import Watchlist from "./Watchlist";

type Tab = "sectors" | "watchlist";

export default function Home({ tab }: { tab: Tab }) {
  const [cats, setCats] = useState<CategoryTop[] | null>(null);
  const [sample, setSample] = useState(false);
  const [updated, setUpdated] = useState<Date | null>(null);
  const [buy, setBuy] = useState<Record<string, BuyLevel>>({});
  const list = useWatchlist();
  const region = useRegion();
  const sectors = useSectors();
  const asked = useRef(0);

  const load = () => {
    const ask = ++asked.current; // ignore an answer for sectors that have since changed
    return fetchTop().then((r) => {
      if (ask !== asked.current) return;
      setCats(r.data);
      setSample(r.sample);
      setUpdated(new Date());
    });
  };

  useEffect(() => {
    setCats(null);
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [region, sectors]);

  // Buy prices move once a day, so load them once per set of stocks, not on every price refresh.
  const symbolKey = [...new Set(cats?.flatMap((c) => c.top.map((q) => q.symbol)) ?? [])].sort().join(",");
  useEffect(() => {
    if (!symbolKey) return;
    return loadBuyPrices(symbolKey.split(","), setBuy);
  }, [symbolKey]);

  return (
    <main className="page with-tabs">
      <header className="top-bar">
        <div>
          <h1>{tab === "sectors" ? "Market Craze" : "Watchlist"}</h1>
          <p className="muted small">
            {tab === "sectors"
              ? `Top 5 by 3-yr sales & operating profit${updated ? ` · ${updated.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : ""}`
              : `${list.length} ${list.length === 1 ? "stock" : "stocks"} · ranked by sales, profit & signal`}
          </p>
        </div>
        {tab === "sectors" && (
          <button className="icon-btn" onClick={load} aria-label="Refresh">
            ↻
          </button>
        )}
      </header>

      <div className="region-row">
        <div className="seg region" role="tablist" aria-label="Market">
          <button className={region === "us" ? "on" : ""} onClick={() => setRegion("us")}>
            🇺🇸 US
          </button>
          <button className={region === "in" ? "on" : ""} onClick={() => setRegion("in")}>
            🇮🇳 India
          </button>
        </div>
        <InstallButton />
      </div>

      {tab === "watchlist" ? (
        <Watchlist />
      ) : (
        <>
          {sample && <SampleBanner />}
          <div className="sector-picker" role="group" aria-label="Sectors to show">
            {/* shown sectors first, then the ones you can add */}
            {[...categoriesFor(region)].sort((a, b) => +sectors.includes(b.id) - +sectors.includes(a.id)).map((c) => {
              const on = sectors.includes(c.id);
              return (
                <button
                  key={c.id}
                  className={`sector-chip${on ? " on" : ""}`}
                  aria-pressed={on}
                  disabled={on && sectors.length === 1}
                  onClick={() => toggleSector(c.id)}
                >
                  <span aria-hidden>{on ? "✓" : "+"}</span> {c.name}
                </button>
              );
            })}
          </div>
          {!cats && <p className="muted center">Loading markets…</p>}
          {cats?.map((c) => (
            <section key={c.id} className="card">
              <h2>
                <span aria-hidden>{c.emoji}</span> {c.name}
              </h2>
              {c.top.length === 0 && <p className="muted small">Prices didn't load this time. Retrying shortly…</p>}
              <Rows quotes={c.top} cat={c.id} list={list} buy={buy} numbered />
            </section>
          ))}
          <footer className="muted small center foot">
            Ranked mainly on the last 3 fiscal years of sales and operating profit (size, growth and margin)
            {region === "in" ? ", with today's move as a tie-breaker. Data: Upstox (NSE), Yahoo Finance, Wikipedia, Google News." : ", plus Wall Street analyst consensus as a minor factor. Data: SEC filings via Finnhub, Yahoo Finance."}{" "}
            Not financial advice.
          </footer>
        </>
      )}

      <nav className="tabbar">
        <a href="#/" className={tab === "sectors" ? "on" : ""}>
          <span aria-hidden>📊</span>
          Sectors
        </a>
        <a href="#/watchlist" className={tab === "watchlist" ? "on" : ""}>
          <span aria-hidden>★</span>
          Watchlist
        </a>
      </nav>
    </main>
  );
}

function Rows({
  quotes,
  cat,
  list,
  buy,
  numbered,
}: {
  quotes: Quote[];
  cat: string;
  list: string[];
  buy: Record<string, BuyLevel>;
  numbered?: boolean;
}) {
  return (
    <ol className="rows">
      {quotes.map((q, i) => (
        <li key={q.symbol}>
          <a className="row" href={`#/c/${encodeURIComponent(q.symbol)}?cat=${cat}`}>
            {numbered && <span className="rank">{i + 1}</span>}
            <span className="sym">
              <strong>
                {q.symbol}
                {list.includes(q.symbol) && <span className="star-mini"> ★</span>}
              </strong>
              <span className="muted small ellipsis">{q.name}</span>
              {q.fundamentals && <span className="fin-line tiny">{shortSummary(q.fundamentals)}</span>}
              {q.rating && (
                <span className={`rating r-${q.rating.label.replace(" ", "").toLowerCase()}`}>
                  {q.rating.label} · {q.rating.analysts} analysts
                </span>
              )}
            </span>
            <span className="px">
              <strong>{usd(q.price)}</strong>
              <span className={`chip ${q.changePct >= 0 ? "up" : "down"}`}>{pct(q.changePct)}</span>
              <BuyTag level={buy[q.symbol]} price={q.price} />
            </span>
          </a>
        </li>
      ))}
    </ol>
  );
}
