import { boardRepository as store } from "../../../store/board-repository.js";

/** A session start owns the terminal until the launch completes. */
export function isStarting(id: string): boolean {
  return store.isStarting(id);
}

/** Limit a state change to the session that passed the checks. */
export function setSessionState(
  ...args: Parameters<typeof store.setSessionStateIfSession>
) {
  return store.setSessionStateIfSession(...args);
}

/** Recheck the active target after terminal reads. */
export function findCard(id: string) {
  return store.getCard(id);
}

/** The expected reason protects a newer notice from a late cleanup. */
export function setStatusReason(
  ...args: Parameters<typeof store.setStatusReason>
) {
  return store.setStatusReason(...args);
}
