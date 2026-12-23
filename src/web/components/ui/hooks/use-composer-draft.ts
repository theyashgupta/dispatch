import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { readDraft, writeDraft, removeDraft } from "./composer-drafts";

type Update = (current: string) => string;
const editors = new Map<string, (update: Update) => void>();

/** A send can settle after its session has been closed or reopened. */
export function clearComposerDraft(id: string) {
  editors.get(id)?.(() => "");
  removeDraft(id);
}

/** Returned text belongs to the server. Keep it separate so even edits leave the draft intact. */
export function useComposerDraft(
  id: string | undefined,
  preset: { text: string } | null,
  unsent?: string | null,
) {
  const [draft, setDraft] = useState(() => {
    const stored = id ? readDraft(id) : "";
    return {
      text: stored || (unsent ? "" : (preset?.text ?? "")),
      source: stored ? "storage" : "preset",
    };
  });
  const [returned, setReturned] = useState(unsent || null);
  const [sendingReturn, setSendingReturn] = useState(false);
  const [shown, setShown] = useState({ preset, unsent });
  if (shown.preset !== preset || shown.unsent !== unsent) {
    setShown({ preset, unsent });
    const available =
      returned === null
        ? draft.source !== "typed" || !draft.text
        : !returned || returned === shown.unsent;
    if (unsent && unsent !== shown.unsent && available) {
      setReturned(unsent);
    } else if (preset && preset !== shown.preset && !draft.text && !returned) {
      setReturned(null);
      setDraft({ text: preset.text, source: "preset" });
    }
  }
  useLayoutEffect(() => {
    if (id && draft.source === "preset" && draft.text)
      writeDraft(id, draft.text);
  }, [id, draft]);
  const latest = useRef(draft.text);
  useLayoutEffect(() => {
    latest.current = draft.text;
  }, [draft.text]);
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
  const editDraft = useCallback(
    (value: string) => {
      latest.current = value;
      setDraft({ text: value, source: "typed" });
      if (!id) return;
      cancel();
      timer.current = setTimeout(flush, 250);
    },
    [id, cancel, flush],
  );
  const apply = useCallback(
    (update: Update) => {
      editDraft(update(latest.current));
      flush();
    },
    [editDraft, flush],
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
    if (returned !== null) {
      if (!keep) {
        setReturned("");
        setSendingReturn(true);
      }
      return (ok: boolean) => {
        setSendingReturn(false);
        setReturned((current) => {
          if (keep) return ok && current === typed ? null : current;
          if (ok) return null;
          return current ? typed + "\n" + current : typed;
        });
      };
    }
    const original = latest.current;
    if (!keep) apply(() => "");
    return (ok: boolean) => {
      if (ok && !keep) return;
      const update: Update = (current) => {
        if (keep) return current === original ? (ok ? "" : typed) : current;
        return current === "" ? typed : typed + "\n" + current;
      };
      const active = id ? editors.get(id) : apply;
      if (active) active(update);
      else if (id) writeDraft(id, update(readDraft(id)));
    };
  }
  const showingReturn = returned !== null;
  const edit = useCallback(
    (value: string) => {
      if (showingReturn) setReturned(value);
      if (!showingReturn || sendingReturn) editDraft(value);
    },
    [showingReturn, sendingReturn, editDraft],
  );
  return { text: returned ?? draft.text, edit, beginSend };
}
