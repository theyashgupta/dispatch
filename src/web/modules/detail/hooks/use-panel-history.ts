import { useCallback, useEffect, useRef } from "react";
import {
  INITIAL_PANEL_HISTORY,
  panelHistoryLeft,
  panelHistoryPopped,
  panelHistoryPushed,
} from "@/modules/detail/domain/panel-history";

/**
 * The router index of the current history entry.
 *
 * @remarks A router push raises it and a router replace keeps it, so it tells a navigation from a
 * changed search on the panel entry.
 */
function routerIndex(): number | undefined {
  const state = window.history.state as { __TSR_index?: number } | null;
  return state?.__TSR_index;
}

/** True when a router push has put a newer entry above the panel entry. */
function navigatedPast(pushedIndex: number | undefined): boolean {
  const index = routerIndex();
  return (
    pushedIndex !== undefined && index !== undefined && index > pushedIndex
  );
}

/**
 * Give the takeover panel a `dspPanel` history entry so the back button closes it, and return the
 * close request every other close path uses.
 *
 * @remarks
 * A `dspPanel` entry left by a reload is replaced on mount, so a stale entry never needs a second
 * back. Every back the panel calls itself is counted, so its popstate echo never closes a card.
 */
export function usePanelHistory(
  active: boolean,
  onClose: () => void,
): () => void {
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  const stateRef = useRef(INITIAL_PANEL_HISTORY);

  useEffect(() => {
    const { dspPanel, ...rest } = (window.history.state ?? {}) as {
      dspPanel?: boolean;
    };
    if (dspPanel === true) {
      window.history.replaceState(rest, "");
    }
    const onPop = () => {
      const next = panelHistoryPopped(stateRef.current);
      stateRef.current = next.state;
      if (next.close) onCloseRef.current();
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const pushedIndexRef = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!active) return;
    pushedIndexRef.current = routerIndex();
    window.history.pushState(
      { ...(window.history.state as object | null), dspPanel: true },
      "",
    );
    stateRef.current = panelHistoryPushed(stateRef.current);
    return () => {
      const next = panelHistoryLeft(
        stateRef.current,
        navigatedPast(pushedIndexRef.current),
      );
      stateRef.current = next.state;
      if (next.back) window.history.back();
    };
  }, [active]);

  return useCallback(() => {
    const next = panelHistoryLeft(
      stateRef.current,
      navigatedPast(pushedIndexRef.current),
    );
    stateRef.current = next.state;
    if (next.back) window.history.back();
    onCloseRef.current();
  }, []);
}
