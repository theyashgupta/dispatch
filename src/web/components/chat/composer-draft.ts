import { mergeRestore } from "./composer-stop";

type Flight = { done: Promise<string | null>; changed: boolean };
const tabs = new WeakMap<Window, Map<string, Flight>>();

function access(key: string, text?: string): string {
  try {
    const store = window.sessionStorage;
    if (text === undefined) return store.getItem(key) ?? "";
    if (text) store.setItem(key, text);
    else store.removeItem(key);
    return text;
  } catch {
    if (text) access(key, "");
  }
  return "";
}

/** Only edits in the sending composer belong after the pending text. */
export function openDraft(id?: string) {
  const key = id && "dsp.draft." + id;
  const tab = globalThis.window;
  const pending = tabs.get(tab) ?? new Map<string, Flight>();
  if (key && tab && !tabs.has(tab)) tabs.set(tab, pending);
  let stored = key ? access(key) : "";
  const inherited = key ? pending.get(key) : undefined;
  let prefix = "";
  let edited = false;
  return {
    initial: stored,
    inherited: inherited?.done,
    edit(text: string) {
      if (inherited) inherited.changed = true;
      edited = true;
      stored = mergeRestore(prefix, text);
      if (key) access(key, stored);
    },
    begin(parked: boolean, recall: boolean) {
      const sent = stored;
      prefix = parked || recall ? "" : sent;
      edited = false;
      let release!: (after: string | null) => void;
      const done = new Promise<string | null>((resolve) => {
        release = resolve;
      });
      const flight = { done, changed: false };
      if (key) pending.set(key, flight);
      return (ok: boolean) => {
        prefix = "";
        if (!key) return true;
        pending.delete(key);
        let after = null;
        const untouched = !flight.changed && !(parked && edited);
        if (ok && !recall && untouched && sent && access(key) === stored) {
          after = stored.slice(sent.length + 1);
          stored = access(key, after);
        }
        release(after);
        return untouched;
      };
    },
    settle(after: string | null) {
      if (!edited && after !== null) stored = after;
      return edited ? null : after;
    },
  };
}
