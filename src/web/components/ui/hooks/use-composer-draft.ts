import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  readDraft,
  readDraftEntry,
  unsentMarker,
  writeDraft,
  removeDraft,
} from "./composer-drafts";

type Update = (current: string) => string;
type Apply = (update: Update) => void;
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
) {
  const [stored] = useState(() => (id ? readDraftEntry(id) : undefined));
  const [draft, setDraft] = useState({
    text: stored?.text ?? preset?.text ?? "",
    suggestion: !stored,
  });
  const [shown, setShown] = useState({ preset, marker: stored?.marker });
  const reported = useMemo(
    () => (unsent ? unsentMarker(unsent) : undefined),
    [unsent],
  );
  const marker = unsent === undefined ? shown.marker : reported;
  if (shown.preset !== preset || shown.marker !== marker) {
    setShown({ preset, marker });
    if (unsent && marker !== shown.marker) {
      setDraft({
        text:
          draft.suggestion || !draft.text ? unsent : unsent + "\n" + draft.text,
        suggestion: false,
      });
    } else if (
      preset &&
      shown.preset !== preset &&
      (draft.suggestion || (!draft.text && !marker))
    ) {
      setDraft({ text: preset.text, suggestion: true });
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
    if (!id || unsent === undefined || persisted.current === reported) return;
    persisted.current = reported;
    cancel();
    writeDraft(id, draft.suggestion ? "" : latest.current, unsent);
  }, [id, unsent, reported, draft.suggestion, cancel]);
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
      const value = update(latest.current);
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
    if (!keep) apply(() => "");
    return (ok: boolean) => {
      if (ok && !keep) return;
      const update = (current: string) => {
        if (keep) return current === original ? (ok ? "" : typed) : current;
        return current === "" ? typed : typed + "\n" + current;
      };
      const active = id ? editors.get(id) : apply;
      if (active) active(update);
      else if (id) writeDraft(id, update(readDraft(id)));
    };
  }
  return { text, edit, beginSend };
}
