import {
  MAX_LOGIN_CODE_LEN,
  type ClaudeLoginView,
} from "../../../../shared/types.js";

export function isSubmittableCode(raw: string): boolean {
  const code = raw.trim();
  return (
    code !== "" && !/[\r\n]/.test(code) && code.length <= MAX_LOGIN_CODE_LEN
  );
}

export function viewAccountId(state: ClaudeLoginView): string | null {
  if ("accountId" in state) return state.accountId;
  if (state.state === "done") return state.account.id;
  return null;
}

/** Decide whether a polled view belongs to another window's login. See docs/adr/login-lifetime.md. */
export function isForeignLogin(
  ownId: string | null,
  seenId: string | null,
  startsPending: boolean,
): boolean {
  if (seenId === null) return false;
  if (ownId !== null) return seenId !== ownId;
  return !startsPending;
}
