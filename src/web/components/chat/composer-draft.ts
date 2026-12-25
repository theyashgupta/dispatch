import type { ComposerAttachment } from "./ComposerAttachments";
import { mergeRestore } from "./composer-stop";

export function unsentPreset(text: string | null) {
  return text ? { text, serverUnsent: true } : null;
}

type Receiver = (text: string, edit?: ComposerAttachment[]) => void;

/**
 * Preserve any draft typed before the edit.
 * @remarks Adapted from T3 Code rewindToMessage.
 */
export function mergeEdit(current: string, text: string) {
  return current && text ? current + "\n\n" + text : current || text;
}

export function restoreEdit(
  id: string,
  text: string,
  items: ComposerAttachment[],
) {
  const key = "dsp.draft." + id;
  const tab = tabs.get(globalThis.window);
  const receive = tab?.live.get(key);
  if (receive) receive(text, items);
  else {
    write(key, mergeEdit(read(key), text));
    if (items.length)
      tab?.files.set(key, [...(tab.files.get(key) ?? []), ...items]);
  }
}
type Flight = {
  done: Promise<string | null>;
  changed: boolean;
  /** A reopened composer shows sent lines too. Only unsent lines survive acceptance. */
  restore: (text: string, remounted: boolean) => string;
};
type Tab = {
  files: Map<string, ComposerAttachment[]>;
  pending: Map<string, Flight>;
  live: Map<string, Receiver>;
};
const tabs = new WeakMap<Window, Tab>();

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

/** Track insertions even when typing splits the submitted text in two. */
function draftEdits(previous: string) {
  let added = new Uint8Array(previous.length);
  return {
    edit(next: string) {
      let start = 0;
      while (start < previous.length && previous[start] === next[start])
        start++;
      let end = previous.length,
        right = next.length;
      while (
        end > start &&
        right > start &&
        previous[end - 1] === next[right - 1]
      ) {
        end--;
        right--;
      }
      const changed = new Uint8Array(next.length);
      changed.set(added.subarray(0, start));
      changed.fill(1, start, right);
      changed.set(added.subarray(end), right);
      if (added.subarray(start, end).includes(0)) changed.fill(1);
      added = changed;
      previous = next;
    },
    remaining() {
      return previous
        .split("")
        .filter((_, index) => added[index])
        .join("");
    },
  };
}

export function mergeReturn(text: string, draft: string) {
  return `\n${draft}\n`.includes(`\n${text}\n`)
    ? draft
    : mergeRestore(text, draft);
}

function restoreStored(
  key: string,
  text: string,
  flight?: Flight,
  remounted = false,
) {
  if (flight && !flight.changed) return flight.restore(text, remounted);
  const current = read(key);
  const next = mergeReturn(text, current);
  if (next !== current) write(key, next);
  return next;
}

/** Deliver a Stop answer to the session that requested it, even after navigation. */
export function restoreDraft(id: string, text: string) {
  const key = "dsp.draft." + id;
  const tab = tabs.get(globalThis.window);
  const receive = tab?.live.get(key);
  if (receive) receive(text);
  else if (text) restoreStored(key, text, tab?.pending.get(key));
}

/** Share pending sends so remounting cannot bypass the send block. */
export function openDraft(id?: string) {
  const key = id && "dsp.draft." + id;
  const tab = globalThis.window;
  const { pending, live, files }: Tab = tabs.get(tab) ?? {
    files: new Map(),
    pending: new Map(),
    live: new Map(),
  };
  if (key && tab && !tabs.has(tab)) tabs.set(tab, { pending, live, files });
  let stored = key ? read(key) : "";
  const inherited = key ? pending.get(key) : undefined;
  let prefix = "";
  let unsent = "";
  let edited = false;
  let edits: ReturnType<typeof draftEdits> | undefined;
  let remainder: string | undefined;
  let notify: Receiver | undefined;
  function restore(text: string, edit?: ComposerAttachment[]) {
    if (edit) {
      stored = mergeEdit(stored, text);
      if (key) write(key, stored);
      notify?.(text, edit);
      return;
    }
    if (key && text) {
      const flight = pending.get(key);
      stored = restoreStored(key, text, flight, flight === inherited);
    }
    notify?.(text);
  }
  return {
    initial: stored,
    returnFiles(items: ComposerAttachment[]) {
      if (key && items.length) files.set(key, items);
    },
    takeFiles() {
      if (!key) return [];
      const items = files.get(key);
      files.delete(key);
      return items ?? [];
    },
    listen(receive: Receiver) {
      notify = receive;
      if (key) live.set(key, restore);
      return () => {
        notify = undefined;
        if (key && live.get(key) === restore) live.delete(key);
      };
    },
    restore,
    refused(text: string) {
      if (remainder !== undefined && !stored.includes(text)) restore(text);
    },
    inherited: inherited?.done.then((text) => {
      if (!edited && text !== null) stored = text;
      return edited ? null : text;
    }),
    afterReload: () => (key ? read("after." + key) : ""),
    remaining: () => remainder,
    edit(text: string) {
      edits?.edit(text);
      if (key && edits) write("after." + key, edits.remaining());
      if (inherited) inherited.changed = true;
      edited = true;
      if (!key) return;
      unsent = text;
      stored = mergeRestore(prefix, text);
      write(key, stored);
    },
    begin(parked: boolean, recall: boolean, submitted?: string) {
      edits = submitted === undefined ? undefined : draftEdits(submitted);
      const sent = stored;
      if (key && edits) write("after." + key, recall ? sent : "");
      prefix = parked || recall ? "" : sent;
      unsent = parked || recall ? sent : "";
      edited = false;
      let release!: (text: string | null) => void;
      const done = new Promise<string | null>((resolve) => {
        release = resolve;
      });
      const flight = {
        done,
        changed: false,
        restore(text: string, remounted: boolean) {
          const next = mergeReturn(text, unsent);
          if (next === unsent) return stored;
          unsent = next;
          stored = remounted
            ? mergeReturn(text, stored)
            : mergeRestore(prefix, unsent);
          if (key) write(key, stored);
          return stored;
        },
      };
      if (key) pending.set(key, flight);
      return (ok: boolean) => {
        remainder = recall && !edited ? undefined : edits?.remaining();
        edits = undefined;
        prefix = "";
        if (!key) return true;
        pending.delete(key);
        const untouched =
          !flight.changed && (submitted !== undefined || !(parked && edited));
        let remaining: string | null =
          ok && !recall && !sent && !read(key) ? "" : null;
        if (
          ok &&
          (!recall || remainder !== undefined) &&
          untouched &&
          read(key) === stored
        ) {
          remaining = remainder ?? (parked && stored === sent ? "" : unsent);
          stored = remaining;
          write(key, remaining);
        }
        release(remaining);
        return untouched;
      };
    },
  };
}
