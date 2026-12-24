import { DONE_LIMIT_MAX } from "../../../../shared/done-limit.js";

interface TicketCounts {
  ticketCount: number | undefined;
  loaded: number;
  visible: number;
  searching: boolean;
  doneTotal: number | undefined;
  loadedDone: number;
  doneLimit: number;
  loadFailed: boolean;
}

export interface TicketLoading {
  hint: string | null;
  button: "Load more" | "Loading…" | null;
}

export function ticketLoading({
  ticketCount,
  loaded,
  visible,
  searching,
  doneTotal,
  loadedDone,
  doneLimit,
  loadFailed,
}: TicketCounts): TicketLoading {
  const moreDone = doneTotal != null && doneTotal > loadedDone;
  if (ticketCount == null ? !moreDone : ticketCount <= loaded) {
    return { hint: null, button: null };
  }

  const loading = !loadFailed && moreDone && doneLimit > loadedDone;
  if (!loadFailed && !loading && doneLimit >= DONE_LIMIT_MAX) {
    return {
      hint: ticketCount == null ? null : "Done card limit reached",
      button: null,
    };
  }

  const button = loading ? "Loading…" : "Load more";
  if (ticketCount == null) return { hint: null, button };
  if (!searching) {
    return { hint: `${loaded} of ${ticketCount} tickets loaded`, button };
  }
  return {
    hint:
      visible === 0
        ? "No loaded tickets match"
        : `${visible} of ${loaded} loaded tickets match`,
    button,
  };
}
