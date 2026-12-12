import { accountOptions, type AccountOption } from "./account-options.js";
import type { MoveSessionAccountResult } from "./session-account-view.js";
import type { ClaudeAccountSummary } from "./types.js";

export const REMOVED_ACCOUNT_NAME = "Removed account";

export interface ComposerAccountView {
  hidden: boolean;
  options: AccountOption[];
  selectedId: string;
  selectedName: string;
  pendingName: string | null;
}

export interface ComposerAccountNote {
  text: string;
  error: boolean;
}

/**
 * Build what the composer account control shows for one session.
 *
 * @remarks The control hides with one account or less, except when the session's account was
 * removed: then the one account left is the way out. A session with no account, or an unloaded
 * list, hides it, so no id ever reads as a name.
 */
export function composerAccountView(input: {
  accounts: readonly ClaudeAccountSummary[] | undefined;
  accountId: string | undefined;
  pendingId: string | undefined;
  now: Date;
}): ComposerAccountView {
  const accounts = input.accounts ?? [];
  const nameOf = (id: string) =>
    accounts.find((a) => a.id === id)?.displayName ?? REMOVED_ACCOUNT_NAME;
  const selectedId = input.accountId ?? "";
  const removed = !accounts.some((a) => a.id === selectedId);
  const options = accountOptions(accounts, input.now);
  return {
    hidden:
      input.accounts === undefined ||
      input.accountId === undefined ||
      options.length === 0 ||
      (options.length === 1 && !removed),
    options,
    selectedId,
    selectedName: nameOf(selectedId),
    pendingName: input.pendingId === undefined ? null : nameOf(input.pendingId),
  };
}

/** Say what a queued account change does when the session's turn ends. */
export function pendingAccountLine(
  pendingName: string,
  sameAccount: boolean,
): string {
  return sameAccount
    ? "Restarts after this turn."
    : `Moves to ${pendingName} after this turn.`;
}

const REFUSAL_COPY: Record<string, (name: string) => string> = {
  "not-found": (name) =>
    `${name} is no longer in Dispatch. Pick another account.`,
  "no-session": () => "This card has no session to move.",
  legacy: () => "This session predates account tracking and cannot move.",
  "limit-unknown": () =>
    "Dispatch found no safe way to leave the usage limit screen. Try again after the limit clears.",
  unconfirmed: () =>
    "Dispatch did not confirm the account change. Reload to check.",
};

/**
 * Give the note for the answer to an account change, or null when nothing needs saying.
 *
 * @remarks A queued change gives no note, because the card's pending account gives the line and
 * clears it when the move runs. A stream session stops its process on a move, so its copy names
 * the next message.
 */
export function accountResultNote(
  result: MoveSessionAccountResult,
  name: string,
  stream: boolean,
): ComposerAccountNote | null {
  if (!result.ok) {
    const copy = Object.hasOwn(REFUSAL_COPY, result.error)
      ? REFUSAL_COPY[result.error]?.(name)
      : undefined;
    return {
      text: copy ?? "Couldn't change the account. Try again.",
      error: true,
    };
  }
  switch (result.outcome) {
    case "queued":
    case "same":
      return null;
    case "recorded":
      return {
        text: `Saved. The next start or Resume uses ${name}.`,
        error: false,
      };
    case "moved":
      return {
        text: stream
          ? `The next message runs on ${name}.`
          : `Moved to ${name}.`,
        error: false,
      };
  }
}
