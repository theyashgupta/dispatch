import type { SessionActivity } from "../../shared/session-activity.js";

const current = new Map<string, { json: string; activity: SessionActivity }>();
const subscribers = new Map<string, Set<(a: SessionActivity) => void>>();

/** The last activity published under `key`, or undefined when none is live. */
export function currentActivity(key: string): SessionActivity | undefined {
  return current.get(key)?.activity;
}

/**
 * Publish the activity of a session, or null to clear it.
 *
 * @remarks The dedupe compares the items only, since `at` changes on every watcher tick. A clear is
 * sent to subscribers as an empty items list, and it is skipped when nothing was live.
 */
export function publishActivity(
  key: string,
  activity: SessionActivity | null,
): void {
  const next = activity ?? { items: [], at: new Date().toISOString() };
  const json = JSON.stringify(next.items);
  const had = current.get(key);
  if (activity === null) {
    if (!had) return;
    current.delete(key);
  } else if (had?.json === json) return;
  else current.set(key, { json, activity: next });
  for (const fn of subscribers.get(key) ?? []) fn(next);
}

/** Call `fn` on each change under `key`. Returns the unsubscribe function. */
export function subscribeActivity(
  key: string,
  fn: (activity: SessionActivity) => void,
): () => void {
  const set = subscribers.get(key) ?? new Set();
  set.add(fn);
  subscribers.set(key, set);
  return () => {
    set.delete(fn);
    if (set.size === 0) subscribers.delete(key);
  };
}
