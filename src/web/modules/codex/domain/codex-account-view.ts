import type { CodexStatus } from "../../../../shared/codex-status.js";

export interface CodexAccountViewModel {
  badge: string;
  tone: "ok" | "warn" | "error";
  lines: string[];
  hint: string | null;
  modelCount: string | null;
}

const PLAN_LABELS: Record<string, string> = {
  free: "Free",
  go: "Go",
  plus: "Plus",
  pro: "Pro",
  prolite: "Pro Lite",
  promax: "Pro Max",
  team: "Team",
  business: "Business",
  enterprise: "Enterprise",
  edu: "Edu",
};

const KEPT_NOTE =
  "Signed in with the Codex CLI. Dispatch does not keep your Codex credential.";

function identity(account: NonNullable<CodexStatus["account"]>): string {
  const who =
    account.maskedEmail ??
    (account.type === "apiKey"
      ? "API key"
      : account.type === "amazonBedrock"
        ? "Amazon Bedrock"
        : account.type);
  const plan =
    account.plan === null ? null : (PLAN_LABELS[account.plan] ?? account.plan);
  return [who, plan, account.workspace]
    .filter((part) => part !== null)
    .join(" · ");
}

/**
 * Map a Codex status to the copy and tone of the Settings account block.
 *
 * @remarks
 * The identity line leads with the masked email, then the plan label, then the workspace.
 */
export function codexAccountView(status: CodexStatus): CodexAccountViewModel {
  switch (status.state) {
    case "ready": {
      const lines = status.account ? [identity(status.account)] : [];
      lines.push(
        status.version === null
          ? KEPT_NOTE
          : `Codex CLI ${status.version}. ${KEPT_NOTE}`,
      );
      const count = status.models.length;
      return {
        badge: "Ready",
        tone: "ok",
        lines,
        hint: null,
        modelCount:
          count === 1 ? "1 model available" : `${count} models available`,
      };
    }
    case "not-signed-in":
      return {
        badge: "Not signed in",
        tone: "warn",
        lines: [],
        hint: "Run codex login in a terminal, then select Recheck.",
        modelCount: null,
      };
    case "not-installed":
      return {
        badge: "Not installed",
        tone: "warn",
        lines: [],
        hint: "Codex CLI was not found on PATH. Install it, then select Recheck.",
        modelCount: null,
      };
    case "error":
      return {
        badge: "Error",
        tone: "error",
        lines: [],
        hint: "Codex CLI did not answer. Run codex doctor in a terminal, then select Recheck.",
        modelCount: null,
      };
  }
}
