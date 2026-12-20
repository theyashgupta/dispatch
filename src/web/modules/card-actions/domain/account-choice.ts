import {
  accountOptions,
  FOLDER_MISSING_REASON,
  SIGNED_OUT_REASON,
  type AccountOption,
} from "../../../../shared/account-options.js";
import { pickStartAccount } from "../../../../shared/start-account.js";
import type { ClaudeAccountSummary } from "../../../../shared/types.js";

export type AccountSourceLabel =
  | "This card"
  | "This review"
  | "Board default"
  | "Active account";

const SOURCE_LABEL = {
  card: "This card",
  board: "Board default",
  global: "Active account",
} as const satisfies Record<string, AccountSourceLabel>;

/**
 * Pick the account the start dialog shows first, with the label of where it came from.
 *
 * @remarks A limited account stays a candidate, because the server's precedence does not skip it. Only a signed-out, folder-missing or unknown account falls through to the next source.
 */
export function preselectAccount(input: {
  options: readonly AccountOption[];
  cardAccount: string | undefined;
  boardDefault: string | null;
  activeId: string;
}): { accountId: string; source: AccountSourceLabel } {
  const pick = pickStartAccount({
    sessionAccount: input.cardAccount,
    boardDefault: input.boardDefault,
    active: input.activeId,
    isUsable: (id) => {
      const reason = input.options.find((o) => o.id === id)?.disabledReason;
      return (
        reason !== undefined &&
        reason !== SIGNED_OUT_REASON &&
        reason !== FOLDER_MISSING_REASON
      );
    },
  });
  return { accountId: pick.accountId, source: SOURCE_LABEL[pick.source] };
}

/**
 * Pick the account the review start dialog shows first: the review's stored account, else the active one.
 *
 * @remarks A review launch uses its stored account even when that account cannot run, and then refuses, so the preselect never falls through to the active account.
 */
export function preselectReviewAccount(
  reviewAccount: string | undefined,
  activeId: string,
): { accountId: string; source: AccountSourceLabel } {
  return reviewAccount === undefined
    ? { accountId: activeId, source: "Active account" }
    : { accountId: reviewAccount, source: "This review" };
}

/**
 * Turn the account list into the options of the review start dialog.
 *
 * @remarks A review start never moves to the account with the most room, so no option gets the threshold note.
 */
export function reviewAccountOptions(
  accounts: readonly ClaudeAccountSummary[],
  now: Date,
): AccountOption[] {
  return accountOptions(accounts, now).map((option) => ({
    id: option.id,
    name: option.name,
    disabledReason: option.disabledReason,
  }));
}

/**
 * Resolve what the account control shows and what the start request sends.
 *
 * @remarks A pick whose option is gone or disabled, or a pick while the control is hidden, counts as no pick, so nothing pins a session out of sight. Only a live pick goes into the request, because with no account key the server runs the same precedence as the preselect.
 */
export function startAccountChoice(input: {
  options: readonly AccountOption[];
  picked: string | null;
  cardAccount: string | undefined;
  boardDefault: string | null;
  activeId: string;
  review?: { account: string | undefined };
}): {
  picked: string | null;
  selectedId: string;
  sourceText: AccountSourceLabel | null;
  accountId: string | undefined;
} {
  const live =
    input.picked !== null &&
    input.options.length > 1 &&
    input.options.some(
      (o) => o.id === input.picked && o.disabledReason === null,
    )
      ? input.picked
      : null;
  if (live !== null) {
    return {
      picked: live,
      selectedId: live,
      sourceText: null,
      accountId: live,
    };
  }
  const preselect =
    input.review === undefined
      ? preselectAccount(input)
      : preselectReviewAccount(input.review.account, input.activeId);
  return {
    picked: null,
    selectedId: preselect.accountId,
    sourceText: preselect.source,
    accountId: undefined,
  };
}

const REFUSAL_COPY: Record<string, (name: string) => string> = {
  "account-unknown": (name) =>
    `Can't start on ${name}: Dispatch no longer knows this account. Pick another account.`,
  "account-folder-missing": (name) =>
    `Can't start on ${name}: its folder is missing. Sign in again in Settings, Accounts, or pick another account.`,
  "account-signed-out": (name) =>
    `Can't start on ${name}: it is signed out. Sign in again in Settings, Accounts, or pick another account.`,
  "session-running": (name) =>
    `Can't start on ${name}: this card's session is still running. Stop it, or start a new session to change the account.`,
};

/** Give the note that tells the user their picked account can no longer run, so the control went back to the preselect. */
export function droppedPickNote(name: string): string {
  return `${name} can no longer run. Keep the account above or pick another.`;
}

/** Give the dialog text for a start the server refused because of the chosen account, or null for another code. */
export function accountRefusalCopy(code: string, name: string): string | null {
  return Object.hasOwn(REFUSAL_COPY, code)
    ? (REFUSAL_COPY[code]?.(name) ?? null)
    : null;
}
