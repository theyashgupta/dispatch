import { z } from "zod";
import {
  CLAUDE_ACCOUNTS_BOUNDS,
  DEFAULT_CLAUDE_ACCOUNT_ID,
  MAX_LOGIN_CODE_LEN,
} from "../../shared/types.js";
import { isAccountId } from "../services/orchestration/claude-accounts.js";
import {
  MAX_ACCOUNT_LABEL_LEN,
  cleanAccountLabel,
} from "../../shared/account-name.js";
import { fieldsOf } from "../shared/http/index.js";

/** A registry account id, or the virtual `default` account. */
export const accountOrDefaultIdSchema = z
  .string("invalid-id")
  .refine(
    (id) => id === DEFAULT_CLAUDE_ACCOUNT_ID || isAccountId(id),
    "invalid-id",
  );

/** An added account id; `default` is refused with its own code because it cannot be removed. */
export const removableAccountIdSchema = accountOrDefaultIdSchema.refine(
  (id) => id !== DEFAULT_CLAUDE_ACCOUNT_ID,
  "default-account",
);

export const activeBodySchema = z.object(
  {
    id: accountOrDefaultIdSchema,
    applyToRunning: z
      .enum(["none", "idle", "all"], "invalid-apply")
      .default("all"),
  },
  "invalid-id",
);

/**
 * The `POST /accounts/login` body, where a missing or array body means a fresh account.
 *
 * @remarks A present `accountId` must be a registry id, so `default` is refused here, and
 * `managedDefault` only takes `true` and never comes with an `accountId`.
 */
export const loginBodySchema = z.preprocess(
  fieldsOf,
  z
    .object(
      {
        accountId: z
          .string("invalid-id")
          .refine((id) => isAccountId(id), "invalid-id")
          .optional(),
        managedDefault: z.literal(true, "invalid-id").optional(),
      },
      "invalid-id",
    )
    .refine(
      (body) =>
        body.accountId === undefined || body.managedDefault === undefined,
      "invalid-id",
    ),
);

/** The `POST /accounts/login/code` body; the code comes out trimmed, one line and at most 512 characters. */
export const loginCodeBodySchema = z.object(
  {
    code: z
      .string("invalid-code")
      .transform((raw) => raw.trim())
      .refine(
        (raw) =>
          raw !== "" && raw.length <= MAX_LOGIN_CODE_LEN && !/[\r\n]/.test(raw),
        "invalid-code",
      ),
  },
  "invalid-code",
);

/**
 * The `PUT /accounts/:id/label` body: a label, or `null` to clear it.
 *
 * @remarks The label is cleaned first, so a label of spaces or control characters clears it. The
 * length check runs on the clean text.
 */
export const labelBodySchema = z.strictObject(
  {
    label: z
      .string("invalid-label")
      .nullable()
      .transform((raw) => (raw === null ? undefined : cleanAccountLabel(raw)))
      .refine(
        (label) => label === undefined || label.length <= MAX_ACCOUNT_LABEL_LEN,
        "label-too-long",
      ),
  },
  "invalid-label",
);

export const chainOrderBodySchema = z.strictObject(
  { order: z.array(z.string("invalid-order"), "invalid-order") },
  "invalid-order",
);

export const chainSettingsBodySchema = z.strictObject(
  {
    autoMove: z.boolean("invalid-settings").optional(),
    thresholdPercent: z
      .number("invalid-settings")
      .int("invalid-settings")
      .min(CLAUDE_ACCOUNTS_BOUNDS.thresholdPercent.min, "invalid-settings")
      .max(CLAUDE_ACCOUNTS_BOUNDS.thresholdPercent.max, "invalid-settings")
      .optional(),
    minDwellMinutes: z
      .number("invalid-settings")
      .int("invalid-settings")
      .min(CLAUDE_ACCOUNTS_BOUNDS.minDwellMinutes.min, "invalid-settings")
      .max(CLAUDE_ACCOUNTS_BOUNDS.minDwellMinutes.max, "invalid-settings")
      .optional(),
    hysteresisPercent: z
      .number("invalid-settings")
      .int("invalid-settings")
      .min(CLAUDE_ACCOUNTS_BOUNDS.hysteresisPercent.min, "invalid-settings")
      .max(CLAUDE_ACCOUNTS_BOUNDS.hysteresisPercent.max, "invalid-settings")
      .optional(),
  },
  "invalid-settings",
);
