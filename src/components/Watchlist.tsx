import { useEffect, useMemo, useState, type FormEvent } from "react";
import { fetchFundamental, fetchOutlook, fetchQuotes } from "../lib/api";
import type { BuyLevel } from "../lib/buyPrice";
import BuyTag from "./BuyTag";
import { loadBuyPrices } from "../lib/buyPrices";
import { pct, usd } from "../lib/format";
import { longSummary, rankByFundamentals } from "../lib/score";
import type { Fundamentals, Quote, Signal } from "../lib/types";
import { useRegion } from "../lib/region";
import { useWatchlist, watchlist } from "../lib/watchlist";
import SampleBanner from "./SampleBanner";
import SignalChip from "./SignalChip";

const SIGNAL_SCORE: Record<Signal, number> = { buy: 1, hold: 0, sell: -1 };

export default function Watchlist() {
  const list = useWatchlist();
  const region = useRegion();
  const [quotes, setQuotes] = useState<Record<string, Quote>>({});
  const [signals, setSignals] = useState<Record<string, { signal: Signal; reason: string }>>({});
  const [fin, setFin] = useState<Record<string, Fundamentals>>({});
  const [buy, setBuy] = useState<Record<string, BuyLevel>>({});
  const [sample, setSample] = useState(false);
  const [input, setInput] = useState("");
  const [error, setError] = useState("");

  const key = region + ":" + list.join(",");
  useEffect(() => {
    if (!list.length) return;
    fetchQuotes(list).then((r) => {
      setSample(r.sample);
      setQuotes(Object.fromEntries(r.data.map((q) => [q.symbol, q])));
    });
    // Annual figures: cached for a day on the server.
    list.forEach((s) =>
      fetchFundamental(s).then((r) => r.data && setFin((prev) => ({ ...prev, [s]: r.data! }))),
    );
    // Outlooks are cached server-side for 12h, so this is cheap after the first view.
    list.forEach((s) => {
      if (signals[s]) return;
      fetchOutlook(s).then((r) =>
        setSignals((prev) => ({ ...prev, [s]: { signal: r.data.signal, reason: r.data.signalReason } })),
      );
    });
  }, [key]);

  // Suggested buy prices: worked out from cached 1-year prices, no AI. Slow ones are retried.
  useEffect(() => (list.length ? loadBuyPrices(list, setBuy) : undefined), [key]);

  const add = (e: FormEvent) => {
    e.preventDefault();
    const s = input.trim().toUpperCase();
    if (!/^[A-Z0-9.&-]{1,20}$/.test(s)) return setError(region === "in" ? "Enter an NSE symbol, e.g. TCS" : "Enter a US ticker, e.g. AAPL");
    setError("");
    watchlist.add(s);
    setInput("");
  };

  // Same ranking as the sector lists: mostly 3-year sales and operating profit, with the AI signal as a minor factor.
  const ranked = useMemo(
    () =>
      rankByFundamentals(
        list,
        (s) => fin[s],
        (s) => SIGNAL_SCORE[signals[s]?.signal ?? "hold"],
      ),
    [list, fin, signals],
  );
  const scores = Object.fromEntries(ranked.map((r) => [r.item, r.score]));
  const sorted = ranked.map((r) => r.item);
  const counts = list.reduce(
    (acc, s) => {
      const sig = signals[s]?.signal;
      if (sig) acc[sig] += 1;
      return acc;
    },
    { buy: 0, hold: 0, sell: 0 } as Record<Signal, number>,
  );

  return (
    <>
      {sample && <SampleBanner />}

      <form className="add-form" onSubmit={add}>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={region === "in" ? "Add NSE symbol (e.g. TCS)" : "Add ticker (e.g. AAPL)"}
          autoCapitalize="characters"
          autoCorrect="off"
          enterKeyHint="done"
          aria-label="Ticker symbol"
        />
        <button type="submit">Add</button>
      </form>
      {error && <p className="small down-text">{error}</p>}

      {!list.length ? (
        <section className="card center">
          <p>Your watchlist is empty.</p>
          <p className="muted small">Add a ticker above, or tap ☆ on any company page.</p>
        </section>
      ) : (
        <>
          <section className="summary">
            <div>
              <strong className="up-text">{counts.buy}</strong>
              <span className="muted tiny">Buy candidates</span>
            </div>
            <div>
              <strong>{counts.hold}</strong>
              <span className="muted tiny">Hold</span>
            </div>
            <div>
              <strong className="down-text">{counts.sell}</strong>
              <span className="muted tiny">Consider selling</span>
            </div>
          </section>

          <section className="card">
            <ol className="rows">
              {sorted.map((s, i) => {
                const q = quotes[s];
                const sig = signals[s];
                const f = fin[s];
                return (
                  <li key={s} className="watch-row">
                    <a className="row" href={`#/c/${encodeURIComponent(s)}`}>
                      <span className="rank">{i + 1}</span>
                      <span className="sym">
                        <strong>{s}</strong>
                        <span className="muted small ellipsis">{q?.name ?? ""}</span>
                      </span>
                      <span className="px">
                        <strong>{q ? usd(q.price) : "—"}</strong>
                        {q && <span className={`chip ${q.changePct >= 0 ? "up" : "down"}`}>{pct(q.changePct)}</span>}
                        <BuyTag level={buy[s]} price={q?.price} />
                      </span>
                    </a>
                    <p className="small fin-summary watch-fin">
                      {f ? (
                        <>
                          {list.length > 1 && <span className="score">Score {scores[s]} · </span>}
                          {longSummary(f)}
                        </>
                      ) : (
                        <span className="muted">3-year sales and profit not available yet.</span>
                      )}
                    </p>
                    <div className="watch-meta">
                      <SignalChip signal={sig?.signal} />
                      <span className="muted tiny grow">{sig?.reason}</span>
                      <button className="link small" onClick={() => watchlist.remove(s)} aria-label={`Remove ${s}`}>
                        Remove
                      </button>
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>
          <p className="disclaimer">
            Ranked mostly on the last 3 years of sales and operating profit (size, growth and margin), with the AI
            signal as a minor factor. Scores compare the stocks on your list with each other. Signals are
            AI-generated estimates from recent news and fundamentals, for information only. Not financial
            advice. Do your own research before buying or selling.
          </p>
        </>
      )}
    </>
  );
}
