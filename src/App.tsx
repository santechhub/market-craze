import { Component as ReactComponent, lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import Home from "./components/Home";

// The company page pulls in the chart library, so load it on demand.
// If its file is gone (the app was updated underneath us), reload onto the new version.
const Company = lazy(() =>
  import("./components/Company").catch((e) => {
    const key = "mc:reloaded";
    if (Date.now() - Number(sessionStorage.getItem(key) ?? 0) > 30_000) {
      sessionStorage.setItem(key, String(Date.now()));
      window.location.reload();
    }
    throw e;
  }),
);

/** Shows a way back instead of a blank screen if a page fails to render. */
class Boundary extends ReactComponent<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(e: unknown) {
    console.error(e);
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="page center">
        <p>Something went wrong loading this page.</p>
        <p>
          <button className="link" onClick={() => window.location.reload()}>
            Reload
          </button>{" "}
          ·{" "}
          <a href="#/" onClick={() => this.setState({ failed: false })}>
            Back to sectors
          </a>
        </p>
      </main>
    );
  }
}

// Tiny hash router: "#/" is home, "#/c/NVDA?cat=ai" is a company page.
function useRoute() {
  const [hash, setHash] = useState(() => window.location.hash || "#/");
  useEffect(() => {
    const on = () => {
      setHash(window.location.hash || "#/");
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return hash;
}

export default function App() {
  const hash = useRoute();
  const m = hash.match(/^#\/c\/([A-Za-z0-9.&%-]+)(?:\?cat=([\w-]+))?/);
  if (m)
    return (
      <Boundary key={hash}>
        <Suspense fallback={<p className="muted center page">Loading…</p>}>
          <Company symbol={decodeURIComponent(m[1]).toUpperCase()} categoryId={m[2]} />
        </Suspense>
      </Boundary>
    );
  return (
    <Boundary key={hash}>
      <Home tab={hash.startsWith("#/watchlist") ? "watchlist" : "sectors"} />
    </Boundary>
  );
}
