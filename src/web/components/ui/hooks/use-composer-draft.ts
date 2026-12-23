import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { readDraft, writeDraft, removeDraft } from "./composer-drafts";

type Update = (current: Box) => Box;
const editors = new Map<string, (update: Update) => void>();

/** A send can settle after its session has been closed or reopened. */
export function clearComposerDraft(id: string) {
  editors.get(id)?.(clear);
  removeDraft(id);
}

type Box = {
  text: string;
  inPlay: boolean;
  source: "stored" | "preset" | "typing" | "send" | "restore";
};

function clear(box: Box): Box {
  return { ...box, text: "", source: "send" };
}

function settle(box: Box, typed: string, keep: boolean, ok: boolean): Box {
  let text = box.text;
  if (ok && keep && text === typed) text = "";
  if (!ok && !keep) text = text === "" ? typed : typed + "\n" + text;
  if (ok && !text && box.inPlay)
    return { text, inPlay: false, source: "restore" };
  return text === box.text ? box : { ...box, text, source: "send" };
}

/** While returned text is in play even an empty box belongs to the ongoing conversation. */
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
    const stored = !unsent && id ? readDraft(id) : "";
    return {
      text: stored || suggestion?.text || "",
      inPlay: !!unsent,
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
        inPlay: entering || box.inPlay,
        source: "preset",
      });
    } else if (entering) {
      setBox({ ...box, inPlay: true });
    }
  } else if (box.source === "restore") {
    setBox({ text: id ? readDraft(id) : "", source: "stored", inPlay: false });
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
    if (!id || box.inPlay) return;
    if (box.source === "typing") timer.current = setTimeout(flush, 250);
    else if (box.source === "preset" && box.text) writeDraft(id, box.text);
  }, [box, id, cancel, flush]);

  const edit = useCallback((text: string) => {
    setBox((current) => ({ ...current, text, source: "typing" }));
  }, []);

  const apply = useCallback(
    (update: Update) => {
      const current = latest.current;
      if (current.inPlay) {
        setBox(update);
        return;
      }
      const next = update(current);
      if (next === current) return;
      latest.current = next;
      setBox(next);
      cancel();
      if (id) writeDraft(id, next.text);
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

  function beginSend(typed: string, keep: boolean) {
    if (!keep) {
      if (box.inPlay) setBox(clear);
      else apply(clear);
    }
    return (ok: boolean) => {
      const update: Update = (current) => settle(current, typed, keep, ok);
      if (box.inPlay) {
        setBox(update);
        return;
      }
      const active = id ? editors.get(id) : apply;
      if (active) active(update);
      else if (id && ((keep && ok) || (!keep && !ok))) {
        const text = readDraft(id);
        const next = update({ text, inPlay: false, source: "stored" });
        if (next.text !== text) writeDraft(id, next.text);
      }
    };
  }
  return { text: box.text, edit, beginSend, inPlay: box.inPlay, suggestion };
}
