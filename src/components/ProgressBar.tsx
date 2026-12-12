import { useEffect, useState, useSyncExternalStore } from "react";
import { progress } from "../lib/api";

let snap = progress.get();
const subscribe = (l: () => void) =>
  progress.subscribe(() => {
    snap = progress.get();
    l();
  });

/** Thin bar at the top of the screen while data is loading. Fills as each request finishes. */
export default function ProgressBar() {
  const { started, finished } = useSyncExternalStore(subscribe, () => snap);
  // Creep forward while waiting so a single slow request still shows movement.
  const [creep, setCreep] = useState(0);
  const active = started > 0;
  useEffect(() => {
    if (!active) return;
    setCreep(0);
    const t = setInterval(() => setCreep((c) => c + (1 - c) * 0.08), 300);
    return () => clearInterval(t);
  }, [active, finished]);
  if (!active) return null;
  const done = finished / started;
  const pct = Math.min(100, (done + (1 - done) * 0.9 * creep) * 100 + 5);
  return (
    <div className="progress" role="progressbar" aria-label="Loading" aria-valuenow={Math.round(pct)}>
      <div style={{ width: `${finished >= started ? 100 : pct}%` }} />
    </div>
  );
}
