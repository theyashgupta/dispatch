import type { ChainAccountState } from "./types.js";

export type ChoiceRefusal =
  | "account-unknown"
  | "account-folder-missing"
  | "account-signed-out";

export interface ChoiceFacts {
  known: boolean;
  folder: boolean;
  chainState: ChainAccountState | undefined;
}

export interface StartAccountInput {
  sessionAccount: string | undefined;
  boardDefault: string | null;
  active: string;
  isUsable: (id: string) => boolean;
}

export interface StartAccountPick {
  accountId: string;
  source: "card" | "board" | "global";
  warning?: string;
}

const SESSION_ACCOUNT_GONE =
  "The account of this session is no longer available, so the session started on another account";
const BOARD_DEFAULT_GONE =
  "The board default account is no longer available, so the session started on the global account";

/**
 * The reason a start cannot use an account the user chose, or null when it can.
 *
 * @remarks A chosen account never falls through to another one, so a removed, folderless or
 * signed-out choice is refused before the start begins.
 */
export function choiceRefusal(facts: ChoiceFacts): ChoiceRefusal | null {
  if (!facts.known) return "account-unknown";
  if (!facts.folder) return "account-folder-missing";
  if (
    facts.chainState === "needs-login" ||
    facts.chainState === "login-expired"
  ) {
    return "account-signed-out";
  }
  return null;
}

/**
 * The account a start uses when the user chose none: the card session's account, then the board
 * default, then the global active account.
 *
 * @remarks The session account comes first, so a restart or a new session on a card keeps the
 * account the card runs on. An account that cannot run (removed, folderless or signed out) is
 * skipped with a warning for the card.
 */
export function pickStartAccount(input: StartAccountInput): StartAccountPick {
  const { sessionAccount, boardDefault, active, isUsable } = input;
  const sessionGone = sessionAccount !== undefined && !isUsable(sessionAccount);
  if (sessionAccount !== undefined && !sessionGone) {
    return { accountId: sessionAccount, source: "card" };
  }
  if (boardDefault !== null && isUsable(boardDefault)) {
    const board = { accountId: boardDefault, source: "board" } as const;
    return sessionGone ? { ...board, warning: SESSION_ACCOUNT_GONE } : board;
  }
  const global = { accountId: active, source: "global" } as const;
  if (sessionGone) return { ...global, warning: SESSION_ACCOUNT_GONE };
  if (boardDefault !== null) return { ...global, warning: BOARD_DEFAULT_GONE };
  return global;
}
