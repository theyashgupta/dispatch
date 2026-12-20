import type { ClaudeAccountSummary } from "../../../../shared/types.js";

export function accountMeta(
  account: Pick<
    ClaudeAccountSummary,
    "managedDefault" | "isDefault" | "orgName"
  >,
): string {
  if (account.managedDefault) return "Default (Dispatch login)";
  if (account.isDefault) return "Your home login";
  return account.orgName;
}
