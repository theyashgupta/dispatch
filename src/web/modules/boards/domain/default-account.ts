import {
  accountOptions,
  FOLDER_MISSING_REASON,
  SIGNED_OUT_REASON,
  type AccountOption,
} from "../../../../shared/account-options.js";
import {
  DEFAULT_CLAUDE_ACCOUNT_ID,
  type ClaudeAccountSummary,
} from "../../../../shared/types.js";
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

function showsField(
  accounts: readonly ClaudeAccountSummary[] | undefined,
): accounts is readonly ClaudeAccountSummary[] {
  return accounts !== undefined && accounts.length > 1;
}

/** Give the listed account id that a stored id points to. See docs/adr/board-policy-values.md. */
function listedId(
  id: string,
  accounts: readonly ClaudeAccountSummary[],
): string | null {
  if (accounts.some((a) => a.id === id)) return id;
  return id === DEFAULT_CLAUDE_ACCOUNT_ID
    ? (accounts.find((a) => a.managedDefault === true)?.id ?? null)
    : null;
}

/** Clear a default account that the loaded list no longer has. See docs/adr/board-policy-values.md. */
export function knownDefaultAccount(
  values: PolicyFormValues,
  accounts: readonly ClaudeAccountSummary[] | undefined,
): PolicyFormValues {
  const id = values.defaultAccountId;
  if (!showsField(accounts) || id === null) return values;
  return listedId(id, accounts) !== null
    ? values
    : { ...values, defaultAccountId: null };
}

/** Build what the default account field shows. See docs/adr/board-policy-values.md. */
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
  const selectedId =
    input.value === null
      ? ACTIVE_ACCOUNT_OPTION
      : (listedId(input.value, input.accounts) ?? input.value);
  const selected = options.find((o) => o.id === selectedId);
  const gone =
    input.stored !== null && listedId(input.stored, input.accounts) === null;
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

export function defaultAccountFromPick(id: string): string | null {
  return id === ACTIVE_ACCOUNT_OPTION ? null : id;
}
