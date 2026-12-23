import { mergeRestore } from "./composer-stop";

type Result = { ok: boolean; text: string | null };
type Flight = { done: Promise<Result>; changed: boolean };
const tabs = new WeakMap<Window, Map<string, Flight>>();

function access(key: string, text?: string): string {
  try {
    const store = window.sessionStorage;
    if (text === undefined) return store.getItem(key) ?? "";
    if (text) store.setItem(key, text);
    else store.removeItem(key);
  } catch {
    if (text) access(key, "");
  }
  return text ?? "";
}

export function openDraft(id?: string) {
  const key = id && "dsp.draft." + id;
  const pending = tabs.get(globalThis.window) ?? new Map<string, Flight>();
  if (key && globalThis.window) tabs.set(window, pending);
  let stored = key ? access(key) : "";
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
      if (key) stored = access(key, mergeRestore(prefix, text));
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
        const intact = !flight.changed && !(parked && edited);
        const take = ok && !recall && intact && sent && access(key) === stored;
        if (take) stored = access(key, stored.slice(sent.length + 1));
        release({ ok, text: take ? stored : null });
        return intact;
      };
    },
  };
}
