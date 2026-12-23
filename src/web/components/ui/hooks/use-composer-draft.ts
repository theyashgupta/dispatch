import { useCallback, useLayoutEffect, useRef, useState } from "react";
import {
  combineDrafts,
  hasReturn,
  readDraftEntry,
  writeDraft,
  removeDraft,
  rememberReturn,
} from "./composer-drafts";

type Update = (current: string, marker?: string) => string;
type Apply = (update: Update, failedText?: string) => void;
const editors = new Map<string, Apply>();

/** A send can settle after its session has been closed or reopened. */
export function clearComposerDraft(id: string) {
  editors.get(id)?.(() => "");
  removeDraft(id);
}

/** The composer remounts for each session. Keep unsaved changes available to pagehide. */
export function useComposerDraft(
  id: string | undefined,
  preset: { text: string } | null,
  unsent?: string | null,
  unsentId?: string,
) {
  const [stored] = useState(() => (id ? readDraftEntry(id) : undefined));
  const [draft, setDraft] = useState<{
    text: string;
    suggestion: boolean;
    restored?: boolean;
  }>({
    text: stored?.text || preset?.text || "",
    suggestion: !stored?.text,
  });
  const [shown, setShown] = useState({
    preset,
    history: rememberReturn(stored ?? {}),
    legacy: "",
  });
  const history = rememberReturn(shown.history, unsent ? unsentId : undefined);
  const marker = history.marker;
  const legacy = unsent && !unsentId ? unsent : "";
  if (
    shown.preset !== preset ||
    shown.history.marker !== marker ||
    shown.legacy !== legacy
  ) {
    setShown({ preset, history, legacy });
    if (unsent && marker && marker !== shown.history.marker) {
      const typed = draft.suggestion ? "" : draft.text;
      const saved = !typed && id ? readDraftEntry(id) : undefined;
      let text = saved && hasReturn(saved, marker) ? saved.text : unsent;
      if (typed) {
        text =
          draft.restored && typed === unsent
            ? typed
            : combineDrafts(unsent, typed);
      }
      setDraft({ text, suggestion: false });
    } else if (
      preset &&
      shown.preset !== preset &&
      (draft.suggestion || !draft.text)
    ) {
      setDraft({ text: preset.text, suggestion: true });
    } else if (legacy && legacy !== shown.legacy && !draft.text) {
      setDraft({ text: legacy, suggestion: true });
    }
  }
  const { text } = draft;
  const latest = useRef(text);
  useLayoutEffect(() => {
    latest.current = text;
  }, [text]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancel = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const handled = useRef(shown.history);
  const flush = useCallback(() => {
    if (!id || timer.current === null) return;
    cancel();
    writeDraft(id, latest.current, undefined, handled.current);
  }, [id, cancel]);
  useLayoutEffect(() => {
    if (!id || !marker || handled.current.marker === marker) return;
    handled.current = shown.history;
    cancel();
    writeDraft(id, latest.current, marker);
  }, [id, shown.history, marker, cancel]);
  const edit = useCallback(
    (value: string, restored = false) => {
      latest.current = value;
      setDraft({ text: value, suggestion: false, restored });
      if (!id) return;
      cancel();
      timer.current = setTimeout(flush, 250);
    },
    [id, cancel, flush],
  );
  const apply = useCallback(
    (update: Update, failedText?: string) => {
      const value = update(latest.current, handled.current.marker);
      edit(value, value === failedText);
      flush();
    },
    [edit, flush],
  );
  useLayoutEffect(() => {
    if (!id) return;
    editors.set(id, apply);
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
      if (editors.get(id) === apply) editors.delete(id);
    };
  }, [id, apply, flush]);

  function beginSend(typed: string, keep: boolean) {
    const original = latest.current;
    const sentMarker = handled.current.marker;
    if (!keep) apply(() => "");
    return (ok: boolean) => {
      if (ok && !keep) return;
      const update: Update = (current, currentMarker) => {
        if (keep) return current === original ? (ok ? "" : typed) : current;
        if (sentMarker !== currentMarker && current.startsWith(typed))
          return current;
        return current === "" ? typed : typed + "\n" + current;
      };
      const active = id ? editors.get(id) : apply;
      if (active) active(update, ok ? undefined : typed);
      else if (id) {
        const saved = readDraftEntry(id);
        writeDraft(id, update(saved?.text ?? "", saved?.marker));
      }
    };
  }
  return { text, edit, beginSend };
}
