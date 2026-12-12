import { pickStartAccount } from "../../../../shared/start-account.js";
import type { ClaudeAccountSummary } from "../../../../shared/types.js";

export const SIGNED_OUT_REASON = "Signed out";
export const FOLDER_MISSING_REASON = "No folder, sign in again";

export interface AccountOption {
  id: string;
  name: string;
  disabledReason: string | null;
  preselectNote?: string;
}

export const THRESHOLD_MOVE_NOTE =
  "With no pick, the start moves to the account with the most room, if one has room.";

export type AccountSourceLabel =
  | "This card"
  | "Board default"
  | "Active account";

const SOURCE_LABEL = {
  card: "This card",
  board: "Board default",
  global: "Active account",
} as const satisfies Record<string, AccountSourceLabel>;

const CLOCK_FORMAT: Intl.DateTimeFormatOptions = {
  hour: "numeric",
  minute: "2-digit",
};

/**
 * Format the end of a limit like the account popover's "Limited until" line.
 *
 * @remarks The popover format is private to the accounts module, and a domain file does not import another module, so the same options live here.
 */
function limitClock(at: Date, now: Date): string {
  return at.toDateString() !== now.toDateString()
    ? at.toLocaleString(undefined, { weekday: "short", ...CLOCK_FORMAT })
    : at.toLocaleTimeString(undefined, CLOCK_FORMAT);
}

function disabledReason(
  account: ClaudeAccountSummary,
  now: Date,
): string | null {
  if (account.state === "needs-login" || account.state === "login-expired") {
    return SIGNED_OUT_REASON;
  }
  if (account.folderMissing === true) return FOLDER_MISSING_REASON;
  if (account.state === "limited" && account.limitedUntil !== null) {
    const at = new Date(account.limitedUntil);
    if (at.getTime() > now.getTime()) {
      return `At its limit until ${limitClock(at, now)}`;
    }
  }
  return null;
}

/**
 * Turn the account list into the options of the start dialog's account control, in the given order.
 *
 * @remarks Only a limit from the user's threshold gets a preselect note, because the server swaps a
 * preselected account at its limit for the chain account with the most room only in that case.
 */
export function accountOptions(
  accounts: readonly ClaudeAccountSummary[],
  now: Date,
): AccountOption[] {
  return accounts.map((account) => {
    const reason = disabledReason(account, now);
    const moves =
      reason !== null &&
      account.state === "limited" &&
      account.limitSource === "threshold";
    return {
      id: account.id,
      name: account.displayName,
      disabledReason: reason,
      ...(moves ? { preselectNote: THRESHOLD_MOVE_NOTE } : {}),
    };
  });
}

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
  const preselect = preselectAccount(input);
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
