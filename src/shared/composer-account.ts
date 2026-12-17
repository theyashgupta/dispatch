import { accountOptions, type AccountOption } from "./account-options.js";
import type { MoveSessionAccountResult } from "./session-account-view.js";
import { isStreamCard } from "./stream-session.js";
import {
  DEFAULT_CLAUDE_ACCOUNT_ID,
  type Card,
  type ClaudeAccountSummary,
} from "./types.js";

const REMOVED_ACCOUNT_NAME = "Removed account";

interface ComposerAccountView {
  hidden: boolean;
  options: AccountOption[];
  selectedId: string;
  selectedName: string;
  pendingLine: string | null;
}

export interface ComposerAccountNote {
  text: string;
  error: boolean;
}

export interface AccountPickNote {
  sessionId: string | undefined;
  fromId: string;
  targetId: string;
  note: ComposerAccountNote | null;
  seenTarget?: boolean;
}

export interface ComposerAccount {
  options: AccountOption[];
  selectedId: string;
  selectedName: string;
  pending: boolean;
  notes: { text: string; error: boolean }[];
  onPick: (id: string) => void;
}

/**
 * Build what the composer account control shows for one session.
 *
 * @remarks The control hides with one account or less, except when the session's account was
 * removed: then the one account left is the way out. A session with no account id runs on the home
 * login, so it reads as Default. The plain Default id resolves to the list's default account,
 * because the server can list that account under its own id.
 */
export function composerAccountView(input: {
  accounts: readonly ClaudeAccountSummary[] | undefined;
  sessionId: string | undefined;
  accountId: string | undefined;
  pendingId: string | undefined;
  now: Date;
}): ComposerAccountView {
  const accountId =
    input.sessionId === undefined
      ? undefined
      : (input.accountId ?? DEFAULT_CLAUDE_ACCOUNT_ID);
  const accounts = input.accounts ?? [];
  const find = (id: string) =>
    accounts.find((a) => a.id === id) ??
    (id === DEFAULT_CLAUDE_ACCOUNT_ID
      ? accounts.find((a) => a.isDefault)
      : undefined);
  const selected = find(accountId ?? "");
  const pending =
    input.pendingId === undefined ? undefined : find(input.pendingId);
  const options = accountOptions(accounts, input.now);
  return {
    hidden:
      input.accounts === undefined ||
      accountId === undefined ||
      options.length === 0 ||
      (options.length === 1 && selected !== undefined),
    options,
    selectedId: selected?.id ?? accountId ?? "",
    selectedName: selected?.displayName ?? REMOVED_ACCOUNT_NAME,
    pendingLine:
      input.pendingId === undefined
        ? null
        : pendingAccountLine(
            pending?.displayName ?? REMOVED_ACCOUNT_NAME,
            pending !== undefined && pending === selected,
          ),
  };
}

/** Say what a queued account change does when the session's turn ends. */
function pendingAccountLine(pendingName: string, sameAccount: boolean): string {
  return sameAccount
    ? "Restarts after this turn."
    : `Moves to ${pendingName} after this turn.`;
}

type ChatViewSession = Parameters<typeof isStreamCard>[0] &
  Pick<Card, "tmuxSession">;

const inChatView = (session: ChatViewSession): boolean =>
  isStreamCard(session) && session.tmuxSession == null;

/**
 * Keep the last account pick after a message was sent, or null when the send made it stale.
 *
 * @remarks The note of a chat-view move names the next message, so that message ends it. The note of
 * a terminal session names a move that already happened, so a send leaves it.
 */
export function pickAfterSend(
  pick: AccountPickNote | null,
  session: ChatViewSession,
): AccountPickNote | null {
  return inChatView(session) ? null : pick;
}

/**
 * Give the note for the answer to an account change, or null when nothing needs saying.
 *
 * @remarks A refusal shows the message the request glue gave it, so the copy has one source. A
 * queued change gives no note, because the card's pending account gives the line and clears it
 * when the move runs. A move in chat view stops the process, so its copy names the next message; a
 * chat session open in a terminal moves in the terminal.
 */
export function accountResultNote(
  result: MoveSessionAccountResult,
  name: string,
  session: ChatViewSession,
): ComposerAccountNote | null {
  const inChat = inChatView(session);
  if (!result.ok) return { text: result.message, error: true };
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
        text: inChat
          ? `The next message runs on ${name}.`
          : `Moved to ${name}.`,
        error: false,
      };
  }
}

/**
 * Give the note of the last account pick while it still fits what the control shows, else null.
 *
 * @remarks A refusal fits on the account the session had at the pick and on the picked one. A
 * success fits on the picked one, and on the old one only until the control has shown the picked
 * one, so a switch back does not bring an old note back. On any other account a later switch moved
 * the session, so the note would name the wrong account.
 */
export function shownAccountNote(
  pick: AccountPickNote | null,
  session: { sessionId: string | undefined; accountId: string },
): ComposerAccountNote | null {
  if (pick === null || pick.sessionId !== session.sessionId) return null;
  if (session.accountId === pick.targetId) return pick.note;
  const keepsFrom = pick.note?.error === true || pick.seenTarget !== true;
  return keepsFrom && session.accountId === pick.fromId ? pick.note : null;
}

/**
 * Mark the pick as seen once the control shows the picked account, else give the same pick.
 *
 * @remarks Returns the same object when nothing changes, so a state setter does not render again.
 */
export function markPickSeen(
  pick: AccountPickNote | null,
  session: { sessionId: string | undefined; accountId: string },
): AccountPickNote | null {
  if (
    pick === null ||
    pick.seenTarget === true ||
    pick.sessionId !== session.sessionId ||
    session.accountId !== pick.targetId
  ) {
    return pick;
  }
  return { ...pick, seenTarget: true };
}
