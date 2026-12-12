import { Component as ReactComponent, useEffect, useState, type ReactNode } from "react";
import Company from "./components/Company";
import ProgressBar from "./components/ProgressBar";
import Home from "./components/Home";

// The company page is bundled with the rest of the app (not loaded on demand): after an update,
// an already-open app could no longer fetch the old on-demand file and showed a blank page.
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
        <ProgressBar />
        <Company symbol={decodeURIComponent(m[1]).toUpperCase()} categoryId={m[2]} />
      </Boundary>
    );
  return (
    <Boundary key={hash}>
      <ProgressBar />
      <Home tab={hash.startsWith("#/watchlist") ? "watchlist" : "sectors"} />
    </Boundary>
  );
}
