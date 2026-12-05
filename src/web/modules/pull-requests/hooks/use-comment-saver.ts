import { useEffect, useLayoutEffect, useRef } from "react";

const COMMENT_SAVE_MS = 600;

/**
 * Save edited comment texts a short while after the last keystroke, one timer per finding.
 *
 * @remarks `flush` sends every pending text at once and resolves when all saves end, so a post
 * preview never reads a stale comment. Pending texts are also sent on unmount.
 */
export function useCommentSaver(
  save: (findingId: string, text: string) => Promise<unknown>,
) {
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const pending = useRef(new Map<string, string>());
  const saveRef = useRef(save);
  useLayoutEffect(() => {
    saveRef.current = save;
  });

  useEffect(() => {
    const timerMap = timers.current;
    const pendingMap = pending.current;
    return () => {
      for (const timer of timerMap.values()) clearTimeout(timer);
      for (const [id, text] of pendingMap) void saveRef.current(id, text);
    };
  }, []);

  function flush(): Promise<unknown> {
    const entries = [...pending.current];
    for (const timer of timers.current.values()) clearTimeout(timer);
    timers.current.clear();
    pending.current.clear();
    return Promise.all(entries.map(([id, text]) => saveRef.current(id, text)));
  }

  function schedule(findingId: string, text: string) {
    clearTimeout(timers.current.get(findingId));
    pending.current.set(findingId, text);
    timers.current.set(
      findingId,
      setTimeout(() => {
        timers.current.delete(findingId);
        pending.current.delete(findingId);
        void saveRef.current(findingId, text);
      }, COMMENT_SAVE_MS),
    );
  }

  return { schedule, flush };
}
