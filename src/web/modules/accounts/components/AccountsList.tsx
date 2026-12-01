import type { ClaudeAccountSummary } from "../../../../shared/types.js";
import type { UsageThresholds } from "../../../../shared/usage-thresholds.js";
import { ErrorAlert } from "@/components/ErrorAlert";
import { Button } from "@/components/ui/button";
import { AccountRow } from "./AccountRow";
import { ManagedDefaultOffer } from "./ManagedDefaultOffer";

interface AccountsListProps {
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
  reloginDisabled: boolean;
}

export function AccountsList({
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
  reloginDisabled,
}: AccountsListProps) {
  const defaultOnly = accounts.every((account) => account.isDefault);
  const defaultEmail = accounts.find((account) => account.isDefault)?.email;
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

      {loaded && defaultOnly && (
        <p
          className="text-sm text-foreground"
          data-testid="accounts-empty-registry"
        >
          No accounts added yet. Default follows your home login
          {defaultEmail ? ` (${defaultEmail})` : ""}. Add an account to run
          sessions on another login.
        </p>
      )}

      {loaded && (
        <div className="flex flex-col gap-2">
          {accounts.map((account) => (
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
            />
          ))}
        </div>
      )}
    </div>
  );
}
