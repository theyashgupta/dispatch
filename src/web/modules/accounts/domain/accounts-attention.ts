import type {
  ChainAccountState,
  ChainExhaustedRecord,
} from "../../../../shared/types.js";

const LOGIN_STATES: ReadonlySet<ChainAccountState> = new Set([
  "needs-login",
  "login-expired",
]);

/**
 * Count what waits for the user on the Accounts page: each account that needs a login, plus one when every account is at its limit.
 *
 * @remarks
 * Undefined data (the accounts query has not loaded) counts 0, so the badge never shows a guess.
 */
export function accountsAttentionCount(
  data:
    | {
        accounts: readonly { state: ChainAccountState }[];
        chain: { exhausted: ChainExhaustedRecord | null };
      }
    | undefined,
): number {
  if (data === undefined) return 0;
  const logins = data.accounts.filter((a) => LOGIN_STATES.has(a.state)).length;
  return logins + (data.chain.exhausted === null ? 0 : 1);
}

/** The spoken tail of the account chip label, empty when nothing needs the user. */
export function accountsAttentionText(count: number): string {
  if (count <= 0) return "";
  return count === 1 ? ", 1 needs attention" : `, ${count} need attention`;
}
