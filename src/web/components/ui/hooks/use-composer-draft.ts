import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { readDraftEntry, writeDraft, removeDraft } from "./composer-drafts";

type Update = (current: string, marker?: string) => string;
type Apply = (update: Update) => void;
const editors = new Map<string, Apply>();

/** A send can settle after its session has been closed or reopened. */
export function clearComposerDraft(id: string) {
  editors.get(id)?.(() => "");
  removeDraft(id);
}

/** A failed send can restore the same text before or after its status poll. */
function mergeReturned(text: string, current: string) {
  if (!current) return text;
  return current.startsWith(text) ? current : text + "\n" + current;
}

/** The composer remounts for each session. Keep unsaved changes available to pagehide. */
export function useComposerDraft(
  id: string | undefined,
  preset: { text: string } | null,
  unsent?: string | null,
  unsentId?: string,
) {
  const [stored] = useState(() => (id ? readDraftEntry(id) : undefined));
  const [draft, setDraft] = useState({
    text: stored?.text || preset?.text || "",
    suggestion: !stored?.text,
  });
  const [shown, setShown] = useState({
    preset,
    marker: stored?.marker,
    legacy: "",
  });
  const marker = unsent && unsentId ? unsentId : shown.marker;
  const legacy = unsent && !unsentId ? unsent : "";
  if (
    shown.preset !== preset ||
    shown.marker !== marker ||
    shown.legacy !== legacy
  ) {
    setShown({ preset, marker, legacy });
    if (unsent && marker !== shown.marker) {
      const saved = id ? readDraftEntry(id) : undefined;
      if (saved && saved.marker === marker) {
        if (draft.suggestion || draft.text === stored?.text) {
          setDraft({
            text: saved.text || preset?.text || "",
            suggestion: !saved.text,
          });
        }
      } else {
        setDraft({
          text: mergeReturned(unsent, draft.suggestion ? "" : draft.text),
          suggestion: false,
        });
      }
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
  const flush = useCallback(() => {
    if (!id || timer.current === null) return;
    cancel();
    writeDraft(id, latest.current);
  }, [id, cancel]);
  const persisted = useRef(stored?.marker);
  useLayoutEffect(() => {
    if (!id || !marker || persisted.current === marker) return;
    persisted.current = marker;
    if (readDraftEntry(id)?.marker === marker) return;
    cancel();
    writeDraft(id, latest.current, marker);
  }, [id, marker, cancel]);
  const edit = useCallback(
    (value: string) => {
      latest.current = value;
      setDraft({ text: value, suggestion: false });
      if (!id) return;
      cancel();
      timer.current = setTimeout(flush, 250);
    },
    [id, cancel, flush],
  );
  const apply = useCallback(
    (update: Update) => {
      const value = update(latest.current, persisted.current);
      edit(value);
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
    const sentMarker = persisted.current;
    if (!keep) apply(() => "");
    return (ok: boolean) => {
      if (ok && !keep) return;
      const update: Update = (current, currentMarker) => {
        if (keep) return current === original ? (ok ? "" : typed) : current;
        if (sentMarker !== currentMarker) return mergeReturned(typed, current);
        return current === "" ? typed : typed + "\n" + current;
      };
      const active = id ? editors.get(id) : apply;
      if (active) active(update);
      else if (id) {
        const saved = readDraftEntry(id);
        writeDraft(id, update(saved?.text ?? "", saved?.marker));
      }
    };
  }
  return { text, edit, beginSend };
}
