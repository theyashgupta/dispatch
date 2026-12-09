import { useEffect, useState } from "react";

/**
 * The current time in milliseconds, refreshed once a second while `active`.
 *
 * @remarks Only the component that shows a timer calls it, so the tick re-renders that label and not the list.
 */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}
