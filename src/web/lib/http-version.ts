let baseline: string | undefined;
let stale: string | null = null;
const listeners = new Set<() => void>();

/** Keep the first observed version as the baseline for the lifetime of this tab. */
export function noteServerVersion(version: string | null) {
  if (!version) return;
  baseline ??= version;
  const next = baseline === version ? null : version;
  if (next === stale) return;
  stale = next;
  for (const notify of listeners) notify();
}

/** Return a stable snapshot for subscribers until the reported version changes. */
export function staleVersion() {
  return stale;
}

/** Notify readers only when the tab needs a different reload decision. */
export function subscribeVersion(notify: () => void) {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}
