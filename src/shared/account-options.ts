import type { ClaudeAccountSummary } from "./types.js";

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

const CLOCK_FORMAT: Intl.DateTimeFormatOptions = {
  hour: "numeric",
  minute: "2-digit",
};

/** Format the end of a limit like the account popover's "Limited until" line. */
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
 * Turn the account list into the options of an account control, in the given order.
 *
 * @remarks Only a limit from the user's threshold gets a preselect note, because the server swaps a
 * preselected account at its limit for the chain account with the most room only in that case. The
 * server never swaps a pinned account, so `pinnedId` gets no note.
 */
export function accountOptions(
  accounts: readonly ClaudeAccountSummary[],
  now: Date,
  pinnedId?: string,
): AccountOption[] {
  return accounts.map((account) => {
    const reason = disabledReason(account, now);
    const moves =
      reason !== null &&
      account.state === "limited" &&
      account.limitSource === "threshold" &&
      account.id !== pinnedId;
    return {
      id: account.id,
      name: account.displayName,
      disabledReason: reason,
      ...(moves ? { preselectNote: THRESHOLD_MOVE_NOTE } : {}),
    };
  });
}
