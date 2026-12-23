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

/** The server repeats the same unsent message until a send succeeds. */
function mergeUnsent(unsent: string, draft: string) {
  if (!draft) return unsent;
  if (draft === unsent || draft.startsWith(unsent + "\n")) return draft;
  return unsent + "\n" + draft;
}

/** The composer remounts for each session. Keep unsaved changes available to pagehide. */
export function useComposerDraft(
  id: string | undefined,
  preset: { text: string } | null,
  unsent: string | null = null,
) {
  const [draft, setDraft] = useState(() => {
    const stored = id ? readDraft(id) : "";
    return {
      text: unsent ? mergeUnsent(unsent, stored) : stored || preset?.text || "",
      suggestion: !stored && !unsent,
    };
  });
  const [shown, setShown] = useState({ preset, unsent });
  if (shown.preset !== preset || shown.unsent !== unsent) {
    setShown({ preset, unsent });
    if (unsent && unsent !== shown.unsent) {
      setDraft({
        text: mergeUnsent(unsent, draft.suggestion ? "" : draft.text),
        suggestion: false,
      });
    } else if (
      preset &&
      shown.preset !== preset &&
      (draft.suggestion || !draft.text)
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
  useLayoutEffect(() => {
    if (!id || !unsent) return;
    cancel();
    writeDraft(id, latest.current);
  }, [id, unsent, cancel]);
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
