import { useId } from "react";
import type { ClaudeAccountSummary } from "../../../../shared/types.js";
import type { UsageThresholds } from "../../../../shared/usage-thresholds.js";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  MAX_ACCOUNT_LABEL_LEN,
  cleanAccountLabel,
} from "../../../../shared/account-name.js";
import { Item, ItemContent } from "@/components/ui/item";
import { UsageDot } from "./UsageDot";
import { accountMeta } from "@/modules/accounts/domain/account-meta";
import { chainStateBadge } from "@/modules/accounts/domain/chain-state";
import {
  tightestWindow,
  loginExpiryView,
  loginStatus,
  toneFor,
  usageLine,
} from "@/modules/accounts/domain/usage-format";

interface AccountRowProps {
  account: ClaudeAccountSummary;
  active: boolean;
  now: number;
  thresholds: UsageThresholds;
  reloginDisabled: boolean;
  onSwitch: () => void;
  onRelogin: () => void;
  onRemove: () => void;
  onRemoveDuplicate: () => void;
  email?: string;
  onLabel: (label: string | null) => void;
}

export function AccountRow({
  account,
  active,
  now,
  thresholds,
  reloginDisabled,
  onSwitch,
  onRelogin,
  onRemove,
  onRemoveDuplicate,
  email,
  onLabel,
}: AccountRowProps) {
  const tightest =
    account.usage.status === "ok"
      ? tightestWindow(account.usage.windows)
      : null;
  const expiry = loginExpiryView(account.usage.loginExpiresAt, now);
  const statusId = useId();
  const login = loginStatus(account, now);
  const lostLogin = login !== null && !account.renewal;
  const shadowed = account.state === "shadowed-by-home";
  const badge = chainStateBadge(lostLogin ? "login-expired" : account.state);
  const meta = [
    accountMeta(account),
    account.subscriptionType,
    account.lastLoginAt
      ? `signed in ${new Date(account.lastLoginAt).toLocaleString()}`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <Item
      variant="outline"
      size="sm"
      className="gap-2 bg-card p-2 text-foreground"
      data-account-id={account.id}
    >
      <ItemContent className="max-w-full min-w-40 flex-auto gap-1">
        <span
          className="truncate text-sm font-semibold"
          title={account.displayName}
        >
          {account.displayName}
        </span>
        {email !== undefined && email !== account.displayName && (
          <span
            className="truncate text-xs text-muted-foreground"
            title={email}
            data-testid="account-email"
          >
            {email}
          </span>
        )}
        <span className="text-xs text-muted-foreground">{meta}</span>
        {!(account.isDefault && account.managedDefault !== true) && (
          <Input
            key={account.label ?? ""}
            className="h-7 max-w-64 text-sm"
            aria-label={`Label for ${account.displayName}`}
            placeholder="Add a label"
            maxLength={MAX_ACCOUNT_LABEL_LEN}
            defaultValue={account.label ?? ""}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
            }}
            onBlur={(event) => {
              const next = cleanAccountLabel(event.currentTarget.value);
              if (next === account.label) {
                event.currentTarget.value = account.label ?? "";
                return;
              }
              onLabel(next ?? null);
            }}
          />
        )}
        {login ? (
          <span
            id={statusId}
            className={
              login.tone === "down"
                ? "text-xs text-(--status-stale)"
                : "text-xs text-muted-foreground"
            }
          >
            {login.text}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">
            <UsageDot
              tone={tightest ? toneFor(tightest.percent, thresholds) : "muted"}
              className="mr-1 inline-block"
            />
            {usageLine(account.usage)}
          </span>
        )}
        {!login && expiry && (
          <span
            className={
              expiry.tone === "warning"
                ? "text-xs text-(--status-stale)"
                : "text-xs text-muted-foreground"
            }
            data-testid="account-login-expiry"
            data-tone={expiry.tone}
          >
            {expiry.text}
          </span>
        )}
      </ItemContent>
      <div className="flex max-w-full flex-wrap items-center gap-2">
        {(shadowed || lostLogin) && !account.renewal && (
          <Badge tone={badge.tone}>{badge.label}</Badge>
        )}
        <div className="flex items-center gap-1">
          {(!active || (lostLogin && !account.isDefault)) && !shadowed && (
            <Button
              variant="secondary"
              size="md"
              aria-label={`Switch to ${account.displayName}`}
              disabled={lostLogin}
              aria-describedby={lostLogin ? statusId : undefined}
              onClick={onSwitch}
            >
              Switch
            </Button>
          )}
          {shadowed && (
            <Button
              variant="secondary"
              size="md"
              aria-label={`Remove duplicate ${account.displayName}`}
              onClick={onRemoveDuplicate}
            >
              Remove duplicate
            </Button>
          )}
          {!account.isDefault && !shadowed && (
            <>
              {!account.renewal && (
                <Button
                  variant={lostLogin ? "primary" : "secondary"}
                  size="md"
                  disabled={reloginDisabled}
                  onClick={onRelogin}
                >
                  {lostLogin ? "Log in again" : "Re-login"}
                </Button>
              )}
              <Button
                variant={lostLogin ? "ghost" : "secondary"}
                size="md"
                onClick={onRemove}
              >
                Remove
              </Button>
            </>
          )}
        </div>
      </div>
    </Item>
  );
}
