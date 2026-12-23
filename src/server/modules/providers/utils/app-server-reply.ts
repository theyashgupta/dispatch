import { z } from "zod";
import { maskEmail } from "../../../../shared/account-name.js";

interface CodexAccount {
  type: string;
  maskedEmail: string | null;
  plan: string | null;
  workspace: string | null;
}

interface CodexModel {
  id: string;
  label: string;
  efforts: string[];
  defaultEffort: string;
  isDefault: boolean;
}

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

export function splitLines(buffer: string): { lines: string[]; rest: string } {
  const parts = buffer.split("\n");
  const rest = parts.pop() ?? "";
  return { lines: parts.filter((line) => line.trim() !== ""), rest };
}

export function versionFromUserAgent(userAgent: unknown): string | null {
  if (typeof userAgent !== "string") return null;
  return /^[^/\s]+\/(\d+\.\d+\.\d+\S*)/.exec(userAgent)?.[1] ?? null;
}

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
const meter = z.object({
  usedPercent: z.number(),
  windowDurationMins: z.number().nullable(),
  resetsAt: z.number().nullable(),
});
const limits = z.object({
  primary: meter.nullish(),
  secondary: meter.nullish(),
  rateLimitReachedType: z.string().nullish(),
});
const usageSchema = z.object({
  ordinaryUsageAllowed: z.boolean().nullable(),
  rateLimits: limits,
  rateLimitsByLimitId: z.object({ codex: limits.optional() }).nullish(),
});

export function parseRateLimits(result: unknown) {
  const parsed = usageSchema.safeParse(result);
  if (!parsed.success) return null;
  const { ordinaryUsageAllowed, rateLimits, rateLimitsByLimitId } = parsed.data;
  const snapshot = rateLimitsByLimitId?.codex ?? rateLimits;
  const rateLimitReachedType = snapshot.rateLimitReachedType ?? null;
  const windows = [snapshot.primary, snapshot.secondary];
  const weekly = windows.find((w) => w?.windowDurationMins === 10080);
  const session = windows.find((w) => w?.windowDurationMins === 300);
  return {
    ...(weekly && { weekly }),
    ...(session && { session }),
    ordinaryUsageAllowed,
    rateLimitReachedType,
    atLimit:
      rateLimitReachedType !== null || ordinaryUsageAllowed === false
        ? true
        : ordinaryUsageAllowed === true
          ? false
          : null,
  };
}
