import {
  DEFAULT_CLAUDE_ACCOUNT_ID,
  type AccountSessionEntry,
  type ClaudeAccountSummary,
  type ContinueAction,
} from "./types.js";

export interface SessionAccountView {
  accountId: string;
  name: string;
  stale: boolean;
  continueAction?: ContinueAction;
  pendingNote?: string;
}

export interface SessionNote {
  tone: "error" | "info";
  text: string;
}

export type MoveSessionAccountResult =
  | { ok: true; outcome: "moved" | "same" | "queued" | "recorded" }
  | { ok: false; error: string; message: string };

export const MOVE_FAILED_NOTE: SessionNote = {
  tone: "error",
  text: "Couldn't move the session.",
};

/**
 * Name an account for display with the name the server gave it.
 *
 * @remarks
 * An id missing from the list (a removed account) shows as the id itself so the row never blanks,
 * except the Default id, which reads "Default" even when the list has not loaded.
 */
export function accountName(
  accounts: readonly Pick<ClaudeAccountSummary, "id" | "displayName">[],
  id: string,
): string {
  const account = accounts.find((a) => a.id === id);
  if (account === undefined && id === DEFAULT_CLAUDE_ACCOUNT_ID) {
    return "Default";
  }
  return account?.displayName || id;
}

/** Say where a queued move sends the session, or that it restarts when the target is its own account. */
export function pendingNote(targetName: string, sameAccount: boolean): string {
  return sameAccount
    ? "Restarts after this turn"
    : `Moves to ${targetName} after this turn`;
}

export function moveNote(
  result: MoveSessionAccountResult,
  movedText: string,
): SessionNote {
  if (!result.ok) return { tone: "error", text: result.message };
  return {
    tone: "info",
    text: result.outcome === "queued" ? "Queued" : movedText,
  };
}

/**
 * Resolve the plain Default id to the id the list gives the default account.
 *
 * @remarks A card keeps the id its session started with, but the server lists a managed default
 * account under its own id.
 */
function listedAccountId(
  accounts: readonly ClaudeAccountSummary[],
  id: string,
): string {
  return id === DEFAULT_CLAUDE_ACCOUNT_ID
    ? (accounts.find((a) => a.isDefault)?.id ?? id)
    : id;
}

/**
 * Build what a session surface shows about its account: name, stale flag, continue action and
 * pending move.
 *
 * @remarks
 * The account and the pending move come from the live card, because the polled session entry can be
 * a minute old. The entry gives `stale` and `continueAction` only while it names the card's account.
 * An added account has no view until the accounts list loads, so its id never flashes as a name.
 */
export function sessionAccountView(input: {
  sessionId: string | null | undefined;
  accountId: string | null | undefined;
  pendingAccountId?: string;
  accounts: readonly ClaudeAccountSummary[] | undefined;
  sessions: readonly AccountSessionEntry[] | undefined;
}): SessionAccountView | null {
  const listed =
    input.sessionId == null
      ? undefined
      : input.sessions?.find((s) => s.sessionId === input.sessionId);
  const cardAccountId = input.accountId ?? listed?.accountId;
  if (cardAccountId == null) return null;
  if (
    input.accounts === undefined &&
    cardAccountId !== DEFAULT_CLAUDE_ACCOUNT_ID
  ) {
    return null;
  }
  const accounts = input.accounts ?? [];
  const accountId = listedAccountId(accounts, cardAccountId);
  const entry = listed?.accountId === accountId ? listed : undefined;
  const target =
    input.pendingAccountId === undefined
      ? undefined
      : listedAccountId(accounts, input.pendingAccountId);
  return {
    accountId,
    name: accountName(accounts, accountId),
    stale: entry?.stale === true,
    ...(entry?.continueAction !== undefined && {
      continueAction: entry.continueAction,
    }),
    ...(target !== undefined && {
      pendingNote: pendingNote(
        accountName(accounts, target),
        target === accountId,
      ),
    }),
  };
}
