import { z } from "zod";
import { maskEmail } from "../../../../shared/account-name.js";
import type {
  CodexAccount,
  CodexModel,
} from "../../../../shared/codex-status.js";

const accountReplySchema = z.object({
  account: z
    .object({
      type: z.string(),
      email: z.string().nullish(),
      planType: z.string().nullish(),
      workspaceName: z.string().nullish(),
    })
    .nullable(),
  requiresOpenaiAuth: z.boolean(),
});

const modelPageSchema = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      displayName: z.string(),
      hidden: z.boolean(),
      isDefault: z.boolean(),
      defaultReasoningEffort: z.string(),
      supportedReasoningEfforts: z.array(
        z.object({ reasoningEffort: z.string() }),
      ),
    }),
  ),
  nextCursor: z.string().nullish(),
});

/**
 * Split a stdout buffer into whole JSON lines and the unfinished tail.
 */
export function splitLines(buffer: string): { lines: string[]; rest: string } {
  const parts = buffer.split("\n");
  const rest = parts.pop() ?? "";
  return { lines: parts.filter((line) => line.trim() !== ""), rest };
}

/**
 * Read the CLI version from the app-server `userAgent`, which has the form `<client>/<version> (...)`.
 */
export function versionFromUserAgent(userAgent: unknown): string | null {
  if (typeof userAgent !== "string") return null;
  return /^[^/\s]+\/(\d+\.\d+\.\d+\S*)/.exec(userAgent)?.[1] ?? null;
}

/**
 * Map an `account/read` reply to the login state and the account fields Dispatch shows.
 *
 * @remarks Only the named fields are copied and the email is masked, so the user id and the routing
 * ids of the reply never leave this function. Null means the reply has the wrong shape.
 */
export function parseAccountReply(
  result: unknown,
): { signedIn: boolean; account: CodexAccount | null } | null {
  const parsed = accountReplySchema.safeParse(result);
  if (!parsed.success) return null;
  const { account, requiresOpenaiAuth } = parsed.data;
  if (account === null) return { signedIn: !requiresOpenaiAuth, account: null };
  return {
    signedIn: true,
    account: {
      type: account.type,
      maskedEmail: account.email ? maskEmail(account.email) : null,
      plan: account.planType ?? null,
      workspace: account.workspaceName ?? null,
    },
  };
}

/**
 * Map one `model/list` page to the visible models and the cursor of the next page.
 */
export function parseModelPage(
  result: unknown,
): { models: CodexModel[]; nextCursor: string | null } | null {
  const parsed = modelPageSchema.safeParse(result);
  if (!parsed.success) return null;
  return {
    models: parsed.data.data
      .filter((model) => !model.hidden)
      .map((model) => ({
        id: model.id,
        label: model.displayName,
        efforts: model.supportedReasoningEfforts.map((e) => e.reasoningEffort),
        defaultEffort: model.defaultReasoningEffort,
        isDefault: model.isDefault,
      })),
    nextCursor: parsed.data.nextCursor ?? null,
  };
}
