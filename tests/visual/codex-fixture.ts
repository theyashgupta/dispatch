import type { Page } from "@playwright/test";
import type { CodexState, CodexStatus } from "../../src/shared/codex-status.js";

/**
 * Build a Codex status for a state, with a masked account and three models when ready.
 */
export function codexStatus(state: CodexState): CodexStatus {
  const ready = state === "ready";
  return {
    state,
    version: state === "not-installed" ? null : "0.178.0",
    account: ready
      ? {
          type: "chatgpt",
          maskedEmail: "ya***@example.com",
          plan: "prolite",
          workspace: null,
        }
      : null,
    models: ready
      ? ["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.1-terra"].map((id, i) => ({
          id,
          label: id.toUpperCase(),
          efforts: ["low", "medium", "high"],
          defaultEffort: "medium",
          isDefault: i === 0,
        }))
      : [],
    checkedAt: "2026-10-01T12:00:00.000Z",
  };
}

/**
 * Answer every Codex status read with a fixed status, so no visual test starts a real Codex CLI.
 */
export async function mockCodexStatus(
  page: Page,
  state: CodexState = "ready",
): Promise<void> {
  await page.route("**/api/codex/status*", (route) =>
    route.fulfill({ json: codexStatus(state) }),
  );
}
