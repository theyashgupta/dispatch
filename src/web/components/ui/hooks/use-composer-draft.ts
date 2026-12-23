import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { readDraft, writeDraft, removeDraft } from "./composer-drafts";

type Update = (current: Box) => Box;
const sessionsWithReturns = new Set<string>();
const editors = new Map<string, (update: Update) => void>();

/** A send can settle after its session has been closed or reopened. */
export function clearComposerDraft(id: string) {
  editors.get(id)?.(clear);
  removeDraft(id);
}

type Box = {
  text: string;
  draftsOff: boolean;
  source: "stored" | "preset" | "typing" | "send";
};

function clear(box: Box): Box {
  return { ...box, text: "", source: "send" };
}

/** A session that received returned text leaves drafts and recall off until the page reloads. */
export function useComposerDraft(
  id: string | undefined,
  preset: { text: string } | null,
  unsent?: string | null,
) {
  const suggestion = useMemo(
    () => preset ?? (unsent ? { text: unsent } : null),
    [preset, unsent],
  );
  const [shown, setShown] = useState({ suggestion, unsent });
  const [box, setBox] = useState<Box>(() => {
    const draftsOff = !!unsent || (!!id && sessionsWithReturns.has(id));
    const stored = !draftsOff && id ? readDraft(id) : "";
    return {
      text: stored || suggestion?.text || "",
      draftsOff,
      source: stored ? "stored" : "preset",
    };
  });
  if (shown.suggestion !== suggestion || shown.unsent !== unsent) {
    setShown({ suggestion, unsent });
    const entering = !!unsent && unsent !== shown.unsent;
    const empty = entering && box.source === "stored";
    if (
      suggestion &&
      (shown.suggestion !== suggestion || empty) &&
      (empty || box.text.trim() === "" || box.text === shown.suggestion?.text)
    ) {
      setBox({
        text: suggestion.text,
        draftsOff: entering || box.draftsOff,
        source: "preset",
      });
    } else if (entering) {
      setBox({ ...box, draftsOff: true });
    } else if (!suggestion && !box.draftsOff && box.source === "preset") {
      setBox(clear);
    }
  }

  const latest = useRef(box);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancel = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const flush = useCallback(() => {
    if (!id || timer.current === null) return;
    cancel();
    writeDraft(id, latest.current.text);
  }, [id, cancel]);
  useLayoutEffect(() => {
    latest.current = box;
    cancel();
    if (!id) return;
    if (box.draftsOff) sessionsWithReturns.add(id);
    else if (box.source === "typing") timer.current = setTimeout(flush, 250);
  }, [box, id, cancel, flush]);

  const edit = useCallback((text: string) => {
    setBox((current) => ({ ...current, text, source: "typing" }));
  }, []);

  const apply = useCallback(
    (update: Update) => {
      const current = latest.current;
      if (current.draftsOff) {
        setBox(update);
        return;
      }
      const next = update(current);
      if (next === current) return;
      latest.current = next;
      setBox(next);
      cancel();
      if (id && next.text) writeDraft(id, next.text);
    },
    [id, cancel],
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

  function beginSend(typed: string, keep: boolean, preview = false) {
    if (!keep && !preview) {
      apply(clear);
      if (id && !box.draftsOff && box.source !== "preset") removeDraft(id);
    }
    return (ok: boolean) => {
      if (ok && id) removeDraft(id, typed);
      if (preview || (ok && !keep) || (!ok && keep)) return;
      const update: Update = (current) => {
        if (ok) return current.text === typed ? clear(current) : current;
        const text = current.text ? typed + "\n" + current.text : typed;
        return { ...current, text, source: "send" };
      };
      if (box.draftsOff || (id && sessionsWithReturns.has(id))) {
        setBox(update);
        return;
      }
      if (!ok && box.source === "preset") {
        setBox((current) => (current.text ? update(current) : box));
        return;
      }
      const active = id ? editors.get(id) : apply;
      if (active) active(update);
      else if (id && !ok) {
        const text = readDraft(id);
        const next = update({ text, draftsOff: false, source: "stored" });
        if (next.text !== text) writeDraft(id, next.text);
      }
    };
  }
  return {
    text: box.text,
    edit,
    beginSend,
    draftsOff: box.draftsOff,
    suggestion,
  };
}
