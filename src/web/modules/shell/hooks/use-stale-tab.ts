import { useCallback, useEffect, useState } from "react";
import { checkTab, trackDrafts } from "./stale-tab-check.js";

/** Wait for a safe reload even when the user finishes editing in a background tab. */
export function useStaleTab(version: string | null) {
  useEffect(() => trackDrafts(document), []);
  const [bar, setBar] = useState<{ draft: boolean; dialog: boolean } | null>(
    null,
  );
  const check = useCallback(
    (manual = false) => {
      setBar(version ? checkTab(window, version, manual) : null);
    },
    [version],
  );
  useEffect(() => {
    const inspect = () => check();
    inspect();
    if (!version) return;
    const timer = window.setInterval(inspect, 2000);
    document.addEventListener("visibilitychange", inspect);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", inspect);
    };
  }, [version, check]);
  return bar && version ? { ...bar, onReload: () => check(true) } : null;
}
