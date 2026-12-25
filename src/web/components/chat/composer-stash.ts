import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  admitAttachments,
  toBase64,
} from "../../../shared/composer-attachments.js";
import { SESSION_INPUT_MAX } from "../../../shared/orchestrator-limits.js";
import type { ComposerAttachment } from "./ComposerAttachments";
import { useChatStorage, notifyChatStorage } from "./composer-keys";
import { z } from "zod";
import type { SessionAttachmentUpload } from "../../../shared/session-attachments.js";

const schema = z.object({
  version: z.literal(1),
  entries: z
    .array(
      z.object({
        id: z.string(),
        createdAt: z.string(),
        text: z.string(),
        attachments: z.array(z.object({ name: z.string(), data: z.base64() })),
        droppedNames: z.array(z.string()),
      }),
    )
    .max(100),
});
export type StashEntry = z.infer<typeof schema>["entries"][number];

/** Keep later small files when one file would exceed the entry budget.
 * @remarks Adapted from T3 Code partitionStashAttachments.
 */
export function stashEntry(
  text: string,
  files: SessionAttachmentUpload[],
): StashEntry {
  const attachments: SessionAttachmentUpload[] = [];
  const droppedNames: string[] = [];
  let remaining = 2700000;
  for (const file of files) {
    if (file.data.length > remaining) droppedNames.push(file.name);
    else {
      remaining -= file.data.length;
      attachments.push(file);
    }
  }
  return {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    text: text.trimEnd(),
    attachments,
    droppedNames,
  };
}

/** A broken storage record must not block the composer.
 * @remarks Adapted from T3 Code readStoredEntries.
 */
export function readStash(raw: string | null): StashEntry[] {
  if (!raw) return [];
  try {
    return schema.parse(JSON.parse(raw)).entries;
  } catch {
    return [];
  }
}

/** Read inside the write lock so a slow tab cannot undo another tab's edit.
 * @remarks Adapted from T3 Code latestEntries, stashEntry and takeEntry.
 */
export function updateStash(
  storage: Pick<Storage, "getItem" | "setItem">,
  change: StashEntry | string,
) {
  const entries = readStash(storage.getItem("dsp.stash"));
  if (typeof change === "string") {
    const index = entries.findIndex((e) => e.id === change);
    if (index < 0)
      return "This draft was already removed. Choose another draft.";
    entries.splice(index, 1);
  } else {
    if (entries.length >= 100)
      return "The stash holds 100 drafts. Restore or delete one to make room.";
    entries.unshift(change);
  }
  storage.setItem("dsp.stash", JSON.stringify({ version: 1, entries }));
  return null;
}

/** Preserve the current draft when bringing another prompt back.
 * @remarks Adapted from T3 Code restoreStashEntry.
 */
export function appendPrompt(current: string, text: string) {
  return !text
    ? current
    : current.trim()
      ? current.trimEnd() + "\n\n" + text
      : text;
}

export function skippedPreset(key?: string) {
  try {
    return key
      ? window.sessionStorage.getItem("dsp.skippedPreset." + key)
      : null;
  } catch {
    return null;
  }
}

export function skipPreset(key: string | undefined, text: string | null) {
  if (!key) return;
  try {
    const name = "dsp.skippedPreset." + key;
    if (text) window.sessionStorage.setItem(name, text);
    else window.sessionStorage.removeItem(name);
  } catch {
    return;
  }
}

/** Keep the badge and menu readable when a draft has no text or spans many lines.
 * @remarks Adapted from T3 Code ComposerStashMenu and ComposerStashBadge.
 */
export function stashSnippet(entry: StashEntry) {
  const text =
    entry.text.replace(/\s+/g, " ").trim() ||
    entry.attachments[0]?.name ||
    entry.droppedNames[0] ||
    "Empty draft";
  const chars = Array.from(text);
  return chars.length > 90 ? chars.slice(0, 90).join("") + "…" : text;
}

interface StashOptions {
  prompt: string;
  attachments: ComposerAttachment[];
  blocked: boolean;
  draftKey?: string;
  sending: RefObject<boolean>;
  box: RefObject<HTMLTextAreaElement | null>;
  preview: boolean;
  clear: () => void;
  restore: (text: string, files: ComposerAttachment[]) => void;
}

/** Clear a draft only after its durable write and allow one saved prompt to be recalled directly.
 * @remarks Adapted from T3 Code useComposerStash.
 */
export function useComposerStash({
  prompt,
  attachments,
  blocked,
  draftKey,
  sending,
  box,
  preview,
  clear,
  restore,
}: StashOptions) {
  const rawStash = useChatStorage("dsp.stash");
  const entries = useMemo(() => readStash(rawStash), [rawStash]);
  const [drawer, setDrawer] = useState(false);
  const [emptyDrawer, setEmptyDrawer] = useState(false);
  const [stashNote, setStashNote] = useState<string | null>(null);

  if (drawer && (blocked || (!emptyDrawer && !entries.length)))
    setDrawer(false);
  if (emptyDrawer && entries.length) setEmptyDrawer(false);
  const openDrawer = (next: boolean) => {
    setEmptyDrawer(next && !entries.length);
    setDrawer(next);
  };
  const version = useRef(0);
  useLayoutEffect(() => {
    version.current++;
    return () => {
      version.current++;
    };
  }, [prompt, attachments, blocked, draftKey, preview]);
  const changeStash = (change: StashEntry | string, done: () => void) => {
    if (blocked || sending.current) return;
    const expected = version.current;
    const failed = () =>
      setStashNote(
        "Couldn’t update the stash. Your draft is unchanged. Allow browser storage or free up space and try again.",
      );
    const apply = () => {
      if (version.current !== expected || sending.current) return;
      let error: string | null;
      try {
        error = updateStash(window.localStorage, change);
      } catch {
        failed();
        return;
      }
      if (error) {
        setStashNote(error);
        return;
      }
      version.current++;
      setStashNote(null);
      done();
      notifyChatStorage();
    };
    const locks = window.navigator?.locks;
    if (locks) void locks.request("dsp.stash", apply).catch(failed);
    else apply();
  };
  const warnDropped = (entry: StashEntry) => {
    if (entry.droppedNames.length)
      setStashNote(
        `The stash size limit left out ${entry.droppedNames.join(", ")}. Attach these files again before sending.`,
      );
  };
  const take = (entry: StashEntry, remove: boolean) => {
    if (blocked) return;
    if (remove) {
      changeStash(entry.id, () => {
        if (entries.length === 1) {
          openDrawer(false);
          box.current?.focus();
        }
      });
      return;
    }
    const next = appendPrompt(prompt, entry.text);
    if (next.length > SESSION_INPUT_MAX) {
      setStashNote(
        "The combined draft is too long. Shorten your message before restoring this draft.",
      );
      return;
    }
    const candidates = entry.attachments.map(({ name, data }) => {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      return { name, bytes, size: bytes.length };
    });
    const { accepted, refusals: errors } = admitAttachments(
      attachments,
      candidates,
    );
    if (errors.length) {
      setStashNote(errors.join(" ") + " The draft is still in the stash.");
      return;
    }
    changeStash(entry.id, () => {
      openDrawer(false);
      restore(
        next,
        accepted.map((file) => ({
          ...file,
          id: crypto.randomUUID(),
          url: null,
        })),
      );
      warnDropped(entry);
    });
  };
  const stash = () => {
    if (blocked || sending.current) return;
    if (!prompt.trim() && !attachments.length) {
      if (entries.length === 1) take(entries[0], false);
      else openDrawer(!drawer);
      return;
    }
    const entry = stashEntry(
      prompt,
      attachments.map((a) => ({ name: a.name, data: toBase64(a.bytes) })),
    );
    changeStash(entry, () => {
      openDrawer(false);
      clear();
      warnDropped(entry);
      box.current?.focus();
    });
  };
  return { entries, drawer, openDrawer, stash, take, stashNote };
}
