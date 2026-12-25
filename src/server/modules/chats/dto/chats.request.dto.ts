import { z } from "zod";
import { parseBoardKey } from "../../../../shared/board-key.js";
import {
  CHAT_IDLE_STOP_MINUTES_RANGE,
  CHAT_PERMISSION_MODES,
  CHAT_PROCESS_CAP_RANGE,
  type DeleteChatRequest,
} from "../../../../shared/chats.js";
import { hasDispatchMarker } from "../../../../shared/marker-key.js";
import {
  CARD_ID_MAX,
  ITEM_DESCRIPTION_MAX,
  ITEM_TITLE_MAX,
  SESSION_INPUT_MAX,
} from "../../../../shared/orchestrator-limits.js";
import type { BoardKey } from "../../../../shared/types.js";
import {
  MARKER_ERROR,
  boundedText,
  unknownFieldError,
} from "../../../shared/http/index.js";
import { SESSION_ATTACHMENTS_MAX } from "../../../../shared/session-attachments.js";
import {
  MODEL_VALUE,
  isSessionEffort,
} from "../../../../shared/session-model.js";
import { DEFAULT_CLAUDE_ACCOUNT_ID } from "../../../../shared/types.js";

const DISCARD_DIGITS = String(Number.MAX_SAFE_INTEGER).length;
const FOLDER_MAX = 4096;
const ATTACHMENT_NAME_MAX = 255;
const TITLE_INPUT_MAX = 1_000;

const accountIdSchema = z.union(
  [
    z.literal(DEFAULT_CLAUDE_ACCOUNT_ID, "invalid-account"),
    z.guid("invalid-account"),
  ],
  "invalid-account",
);

export const chatAccountSchema = z.strictObject(
  { accountId: accountIdSchema },
  { error: "invalid-account" },
);

export const chatParamsSchema = z.object(
  { id: z.uuid("unknown-chat") },
  "unknown-chat",
);

const attachmentSchema = z.strictObject(
  {
    name: z
      .string("invalid-attachment")
      .min(1, "invalid-attachment")
      .refine((n) => n.length <= ATTACHMENT_NAME_MAX, "invalid-attachment"),
    data: z.string("invalid-attachment"),
  },
  { error: "invalid-attachment" },
);

const EFFORT_MAX = 64;
const modelChoiceSchema = z.strictObject(
  {
    model: z
      .string("invalid-model")
      .regex(MODEL_VALUE, "invalid-model")
      .optional(),
    effort: z
      .string("invalid-effort")
      .min(1, "invalid-effort")
      .max(EFFORT_MAX, "invalid-effort")
      .optional(),
  },
  { error: "invalid-model-choice" },
);

export const chatModelSchema = z
  .strictObject(modelChoiceSchema.shape, {
    error: unknownFieldError("invalid-model-choice"),
  })
  .refine(
    (b) => b.model !== undefined || b.effort !== undefined,
    "invalid-model-choice",
  );

export const chatSwitchSchema = z
  .strictObject(
    {
      provider: z.enum(["claude", "codex"], "invalid-provider"),
      modelChoice: chatModelSchema.optional(),
      trustFolder: z.boolean("invalid-trust-folder").optional(),
    },
    { error: "invalid-provider" },
  )
  .refine(
    (b) =>
      b.provider === "codex" ||
      b.modelChoice?.effort === undefined ||
      isSessionEffort(b.modelChoice.effort),
    "invalid-effort",
  );

export const repositoryQuerySchema = z.object({
  folder: z
    .string("invalid-folder")
    .trim()
    .min(1, "invalid-folder")
    .max(FOLDER_MAX, "invalid-folder"),
});

export const deleteChatSchema = z.object({
  worktree: z.enum(["keep", "remove"], "invalid-worktree").default("keep"),
  discard: z
    .string("invalid-discard")
    .max(DISCARD_DIGITS, "invalid-discard")
    .regex(/^[1-9][0-9]*$/, "invalid-discard")
    .transform(Number)
    .refine(Number.isSafeInteger, "invalid-discard")
    .optional(),
}) satisfies z.ZodType<DeleteChatRequest>;
export type DeleteChatInput = z.infer<typeof deleteChatSchema>;

export const createChatSchema = z
  .strictObject(
    {
      provider: z.enum(["claude", "codex"], "invalid-provider").optional(),
      folder: repositoryQuerySchema.shape.folder.optional(),
      worktree: z.boolean("invalid-worktree").optional(),
      trustFolder: z.boolean("invalid-trust-folder").optional(),
      permissionMode: z.enum(CHAT_PERMISSION_MODES, "invalid-permission-mode"),
      modelChoice: modelChoiceSchema.optional(),
      accountId: accountIdSchema.optional(),
      text: z
        .string("invalid-text")
        .refine((t) => t.length <= SESSION_INPUT_MAX, "invalid-text"),
      attachments: z
        .array(attachmentSchema, "invalid-attachment")
        .max(SESSION_ATTACHMENTS_MAX, "invalid-attachment")
        .optional(),
      fromCardId: z
        .string("unknown-card")
        .min(1, "unknown-card")
        .max(CARD_ID_MAX, "unknown-card")
        .optional(),
    },
    { error: "invalid-chat" },
  )
  .refine(
    (b) => b.provider !== "codex" || b.permissionMode === "ask",
    "invalid-permission-mode",
  )
  .refine(
    (b) => b.provider !== "codex" || b.accountId === undefined,
    "invalid-account",
  )
  .refine(
    (b) =>
      b.provider === "codex" ||
      b.modelChoice?.effort === undefined ||
      isSessionEffort(b.modelChoice.effort),
    "invalid-effort",
  )
  .refine((b) => b.text.trim() !== "" || (b.attachments?.length ?? 0) > 0, {
    message: "invalid-text",
  });

export type CreateChatInput = z.infer<typeof createChatSchema>;

export const updateChatSchema = z
  .strictObject(
    {
      title: z
        .string("invalid-title")
        .refine((t) => t.length <= TITLE_INPUT_MAX, "invalid-title")
        .optional(),
      pinned: z.boolean("invalid-pinned").optional(),
    },
    { error: "invalid-chat" },
  )
  .refine((b) => b.title !== undefined || b.pinned !== undefined, {
    message: "invalid-chat",
  });

export type UpdateChatInput = z.infer<typeof updateChatSchema>;

export const makeTicketSchema = z
  .strictObject(
    {
      board: z.string("invalid-board").transform((raw, ctx): BoardKey => {
        const key = parseBoardKey(raw);
        if (key === null) {
          ctx.addIssue({ code: "custom", message: "invalid-board" });
          return z.NEVER;
        }
        return key;
      }),
      title: boundedText(ITEM_TITLE_MAX, "invalid-title"),
      description: boundedText(ITEM_DESCRIPTION_MAX, "invalid-description"),
      link: z.boolean("invalid-link"),
    },
    { error: "invalid-ticket" },
  )
  .refine(
    (b) => !hasDispatchMarker(b.title) && !hasDispatchMarker(b.description),
    { message: MARKER_ERROR },
  );

export type MakeTicketInput = z.infer<typeof makeTicketSchema>;

const CHAT_SETTINGS_CODE = "invalid-chat-settings";

function wholeInRange(range: { min: number; max: number }) {
  return z
    .number(CHAT_SETTINGS_CODE)
    .int(CHAT_SETTINGS_CODE)
    .min(range.min, CHAT_SETTINGS_CODE)
    .max(range.max, CHAT_SETTINGS_CODE);
}

export const chatSettingsSchema = z.strictObject(
  {
    idleStopMinutes: wholeInRange(CHAT_IDLE_STOP_MINUTES_RANGE),
    processCap: wholeInRange(CHAT_PROCESS_CAP_RANGE),
  },
  { error: CHAT_SETTINGS_CODE },
);
