import {
  accountOptions,
  FOLDER_MISSING_REASON,
  SIGNED_OUT_REASON,
  type AccountOption,
} from "../../../../shared/account-options.js";
import type { ClaudeAccountSummary } from "../../../../shared/types.js";
import type { PolicyFormValues } from "./policy-form.js";

export const ACTIVE_ACCOUNT_OPTION = "__active__";

export const ACTIVE_ACCOUNT_LABEL = "Use the active account";

export const GONE_DEFAULT_NOTE =
  "The old default account is gone. Save the policy to clear it.";

export interface DefaultAccountView {
  options: AccountOption[];
  selectedId: string;
  name: string;
  hint: string | null;
}

const LASTING_REASONS = new Set([SIGNED_OUT_REASON, FOLDER_MISSING_REASON]);

/** True when the field shows: the account list is loaded and has two accounts or more. */
function showsField(
  accounts: readonly ClaudeAccountSummary[] | undefined,
): accounts is readonly ClaudeAccountSummary[] {
  return accounts !== undefined && accounts.length > 1;
}

/**
 * Clear a default account that the loaded list no longer has, so the field shows the active account.
 *
 * @remarks
 * Only the form values change, the saved values keep the stored id, so the form counts as changed and Save clears the pointer. While the field is hidden nothing changes, so a save never touches a default the user cannot see.
 */
export function knownDefaultAccount(
  values: PolicyFormValues,
  accounts: readonly ClaudeAccountSummary[] | undefined,
): PolicyFormValues {
  const id = values.defaultAccountId;
  if (!showsField(accounts) || id === null) return values;
  return accounts.some((a) => a.id === id)
    ? values
    : { ...values, defaultAccountId: null };
}

/**
 * Build what the default account field shows, or null when the field is hidden.
 *
 * @remarks
 * A limit does not disable an account here: the default is a long-term setting, and the start dialog handles the limit at each start. Only a signed-out account or a missing folder disables one.
 */
export function defaultAccountView(input: {
  accounts: readonly ClaudeAccountSummary[] | undefined;
  stored: string | null;
  value: string | null;
  now: Date;
}): DefaultAccountView | null {
  if (!showsField(input.accounts)) return null;
  const options: AccountOption[] = [
    {
      id: ACTIVE_ACCOUNT_OPTION,
      name: ACTIVE_ACCOUNT_LABEL,
      disabledReason: null,
    },
    ...accountOptions(input.accounts, input.now).map((o) => ({
      id: o.id,
      name: o.name,
      disabledReason:
        o.disabledReason !== null && LASTING_REASONS.has(o.disabledReason)
          ? o.disabledReason
          : null,
    })),
  ];
  const selectedId = input.value ?? ACTIVE_ACCOUNT_OPTION;
  const selected = options.find((o) => o.id === selectedId);
  const gone =
    input.stored !== null && !input.accounts.some((a) => a.id === input.stored);
  return {
    options,
    selectedId,
    name: selected?.name ?? ACTIVE_ACCOUNT_LABEL,
    hint:
      gone && input.value === null
        ? GONE_DEFAULT_NOTE
        : (selected?.disabledReason ?? null),
  };
}

/** Map a picked option to the stored default account, null for the active account. */
export function defaultAccountFromPick(id: string): string | null {
  return id === ACTIVE_ACCOUNT_OPTION ? null : id;
}
