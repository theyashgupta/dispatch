import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { readDraft, writeDraft, removeDraft } from "./composer-drafts";

type Update = (current: string) => string;
type Apply = (update: Update) => void;
const editors = new Map<string, Apply>();

/** A send can settle after its session has been closed or reopened. */
export function clearComposerDraft(id: string) {
  const apply = editors.get(id);
  if (apply) apply(() => "");
  else removeDraft(id);
}

/** The composer remounts for each session. Keep unsaved changes available to pagehide. */
export function useComposerDraft(
  id: string | undefined,
  preset: { text: string } | null,
) {
  const [initial] = useState(() => (id ? readDraft(id) : ""));
  const [text, setText] = useState(initial || preset?.text || "");
  const [shown, setShown] = useState(preset);
  const [restored, setRestored] = useState(Boolean(initial));
  if (shown !== preset) {
    setShown(preset);
    if (!restored && preset && (text.trim() === "" || text === shown?.text))
      setText(preset.text);
  }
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
  const edit = useCallback(
    (value: string) => {
      latest.current = value;
      setText(value);
      setRestored(false);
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
