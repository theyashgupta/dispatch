import { Bot } from "lucide-react";
import type {
  CodexAccount,
  CodexUsageWindow,
} from "../../../../shared/types.js";
import type { UsageThresholds } from "../../../../shared/usage-thresholds.js";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatReset, toneFor } from "@/modules/accounts/domain/usage-format";
import { AccountRowFrame } from "./AccountRowFrame";
import { UsageDot } from "./UsageDot";

interface CodexAccountRowProps {
  account?: CodexAccount;
  now: number;
  thresholds: UsageThresholds;
  onRecheck: () => void;
}

function meetsMinimumVersion(version: string) {
  const [major, minor] = version.split(".").map(Number);
  return (
    major > 0 ||
    (major === 0 && minor >= 178 && !version.startsWith("0.178.0-"))
  );
}

function statusText(account?: CodexAccount) {
  switch (account?.state) {
    case undefined:
      return "Checking Codex…";
    case "not-installed":
      return "Codex is not installed. Install the Codex CLI to see it here.";
    case "too-old":
      if (account.version && meetsMinimumVersion(account.version))
        return `Codex ${account.version} is not supported. A method that Dispatch needs is missing.`;
      return `Codex${account.version ? " " + account.version : ""} is too old. Update to 0.178.0 or later.`;
    case "not-logged-in":
      return "Run codex login in a terminal";
    case "ready":
      if (!account.usage) return "Usage could not be read";
      return account.usage.weekly || account.usage.session
        ? null
        : "No usage window reported";
    default:
      return "Dispatch could not check Codex.";
  }
}

export function CodexAccountRow({
  account,
  now,
  thresholds,
  onRecheck,
}: CodexAccountRowProps) {
  const ready = account?.state === "ready" ? account : undefined;
  const usage = ready?.usage;
  const status = statusText(account);
  const muteDots =
    usage?.atLimit === true &&
    ![usage.weekly, usage.session].some(
      (window) => window && toneFor(window.usedPercent, thresholds) === "down",
    );
  function meter(label: string, window?: CodexUsageWindow) {
    if (!window) return null;
    const date =
      window.resetsAt === null ? null : new Date(window.resetsAt * 1000);
    const reset =
      date && Number.isFinite(date.getTime())
        ? formatReset(date.toISOString(), now)
        : null;
    return (
      <span className="text-xs text-muted-foreground">
        <UsageDot
          tone={muteDots ? "muted" : toneFor(window.usedPercent, thresholds)}
          className="mr-1 inline-block"
        />
        {`${label} ${window.usedPercent}%${reset ? ` (resets ${reset})` : ""}`}
      </span>
    );
  }
  return (
    <AccountRowFrame
      actions={
        <Button
          variant="secondary"
          size="md"
          disabled={!account}
          onClick={onRecheck}
        >
          Recheck
        </Button>
      }
    >
      <span className="flex flex-wrap items-center gap-1 text-sm font-semibold">
        <Bot aria-hidden="true" className="size-4" />
        Codex{usage?.atLimit === true && <Badge tone="warning">At limit</Badge>}
      </span>
      {ready?.maskedEmail && (
        <span
          className="truncate text-xs text-muted-foreground"
          title={ready.maskedEmail}
        >
          {ready.maskedEmail}
        </span>
      )}
      {ready?.plan && (
        <span className="text-xs wrap-anywhere text-muted-foreground">
          {ready.plan}
        </span>
      )}
      {status && (
        <span className="text-xs wrap-anywhere text-muted-foreground">
          {status}
        </span>
      )}
      {meter("Weekly", usage?.weekly)}
      {meter("Session", usage?.session)}
      <span className="text-xs text-muted-foreground">
        The switch to Codex is not active yet. Dispatch starts each session on a
        Claude account.
      </span>
    </AccountRowFrame>
  );
}
