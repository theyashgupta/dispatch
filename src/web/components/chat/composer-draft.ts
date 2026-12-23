import { mergeRestore } from "./composer-stop";

type Result = { ok: boolean; text: string | null };
type Flight = { done: Promise<Result>; changed: boolean };
const tabs = new WeakMap<Window, Map<string, Flight>>();

function read(key: string): string {
  try {
    return window.sessionStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function write(key: string, text: string) {
  try {
    if (text) window.sessionStorage.setItem(key, text);
    else window.sessionStorage.removeItem(key);
  } catch {
    if (text) write(key, "");
  }
}

/** Share pending sends so remounting cannot bypass the send block. */
export function openDraft(id?: string) {
  const key = id && "dsp.draft." + id;
  const tab = globalThis.window;
  const pending = tabs.get(tab) ?? new Map<string, Flight>();
  if (key && tab && !tabs.has(tab)) tabs.set(tab, pending);
  let stored = key ? read(key) : "";
  const inherited = key ? pending.get(key) : undefined;
  let prefix = "";
  let edited = false;
  return {
    initial: stored,
    inherited: inherited?.done.then(({ ok, text }) => {
      if (!edited && text !== null) stored = text;
      return { ok, after: edited ? null : text };
    }),
    edit(text: string) {
      if (inherited) inherited.changed = true;
      edited = true;
      if (!key) return;
      stored = mergeRestore(prefix, text);
      write(key, stored);
    },
    begin(parked: boolean, recall: boolean) {
      const sent = stored;
      prefix = parked || recall ? "" : sent;
      edited = false;
      let release!: (result: Result) => void;
      const done = new Promise<Result>((resolve) => {
        release = resolve;
      });
      const flight = { done, changed: false };
      if (key) pending.set(key, flight);
      return (ok: boolean) => {
        prefix = "";
        if (!key) return true;
        pending.delete(key);
        const untouched = !flight.changed && !(parked && edited);
        let remaining: string | null = null;
        if (ok && !recall && untouched && sent && read(key) === stored) {
          remaining = stored.slice(sent.length + 1);
          stored = remaining;
          write(key, remaining);
        }
        release({ ok, text: remaining });
        return untouched;
      };
    },
  };
}
