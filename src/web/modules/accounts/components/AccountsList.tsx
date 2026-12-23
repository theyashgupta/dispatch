import type { ReactNode } from "react";
import type { ClaudeAccountSummary } from "../../../../shared/types.js";
import type { UsageThresholds } from "../../../../shared/usage-thresholds.js";
import { ErrorAlert } from "@/components/ErrorAlert";
import { Button } from "@/components/ui/button";
import { AccountRow } from "./AccountRow";
import { ManagedDefaultOffer } from "./ManagedDefaultOffer";

interface AccountsListProps {
  codexRow: ReactNode;
  accounts: ClaudeAccountSummary[];
  activeId: string;
  now: number;
  thresholds: UsageThresholds;
  loaded: boolean;
  failed: boolean;
  removeError: string | null;
  addDisabled: boolean;
  managedDefaultOffer: boolean;
  onAdd: () => void;
  onManagedLogin: () => void;
  onSwitch: (account: ClaudeAccountSummary) => void;
  onRelogin: (account: ClaudeAccountSummary) => void;
  onRemove: (account: ClaudeAccountSummary) => void;
  onRemoveDuplicate: (account: ClaudeAccountSummary) => void;
  emails: ReadonlyMap<string, string>;
  onLabel: (account: ClaudeAccountSummary, label: string | null) => void;
  reloginDisabled: boolean;
}

export function AccountsList({
  codexRow,
  accounts,
  activeId,
  now,
  thresholds,
  loaded,
  failed,
  removeError,
  addDisabled,
  managedDefaultOffer,
  onAdd,
  onManagedLogin,
  onSwitch,
  onRelogin,
  onRemove,
  onRemoveDuplicate,
  emails,
  onLabel,
  reloginDisabled,
}: AccountsListProps) {
  return (
    <div className="flex flex-col gap-4" data-testid="accounts-tab">
      <div className="flex justify-between gap-2">
        <span className="text-base text-foreground">
          Claude logins Dispatch can launch sessions on. The Default account is
          your own login on this Mac; added accounts keep their own Claude
          config directory.
        </span>
        <Button
          variant="primary"
          size="md"
          className="px-4"
          onClick={onAdd}
          disabled={addDisabled}
        >
          Add account
        </Button>
      </div>

      {managedDefaultOffer && (
        <ManagedDefaultOffer disabled={addDisabled} onLogin={onManagedLogin} />
      )}

      {!loaded && (
        <span className="text-xs text-muted-foreground">Loading…</span>
      )}
      {failed && <ErrorAlert>Couldn't load Claude accounts.</ErrorAlert>}
      {removeError && <ErrorAlert>{removeError}</ErrorAlert>}

      <div className="flex flex-col gap-2">
        {loaded &&
          accounts.map((account) => (
            <AccountRow
              key={account.id}
              account={account}
              active={account.id === activeId}
              now={now}
              thresholds={thresholds}
              reloginDisabled={reloginDisabled}
              onSwitch={() => onSwitch(account)}
              onRelogin={() => onRelogin(account)}
              onRemove={() => onRemove(account)}
              onRemoveDuplicate={() => onRemoveDuplicate(account)}
              email={emails.get(account.id)}
              onLabel={(label) => onLabel(account, label)}
            />
          ))}
        {codexRow}
      </div>
    </div>
  );
}
