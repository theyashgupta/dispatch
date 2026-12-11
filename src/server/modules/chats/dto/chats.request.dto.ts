import { z } from "zod";
import { CHAT_PERMISSION_MODES } from "../../../../shared/chats.js";
import { SESSION_INPUT_MAX } from "../../../../shared/orchestrator-limits.js";
import { SESSION_ATTACHMENTS_MAX } from "../../../../shared/session-attachments.js";
import {
  MODEL_VALUE,
  SESSION_EFFORTS,
} from "../../../../shared/session-model.js";

const FOLDER_MAX = 4096;
const ATTACHMENT_NAME_MAX = 255;

/** The `:id` param of a chat route: a UUID. */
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

const modelChoiceSchema = z.strictObject(
  {
    model: z
      .string("invalid-model")
      .regex(MODEL_VALUE, "invalid-model")
      .optional(),
    effort: z.enum(SESSION_EFFORTS, "invalid-effort").optional(),
  },
  { error: "invalid-model-choice" },
);

export const createChatSchema = z
  .strictObject(
    {
      folder: z
        .string("invalid-folder")
        .trim()
        .min(1, "invalid-folder")
        .refine((f) => f.length <= FOLDER_MAX, "invalid-folder")
        .optional(),
      permissionMode: z.enum(CHAT_PERMISSION_MODES, "invalid-permission-mode"),
      modelChoice: modelChoiceSchema.optional(),
      text: z
        .string("invalid-text")
        .refine((t) => t.length <= SESSION_INPUT_MAX, "invalid-text"),
      attachments: z
        .array(attachmentSchema, "invalid-attachment")
        .max(SESSION_ATTACHMENTS_MAX, "invalid-attachment")
        .optional(),
    },
    { error: "invalid-chat" },
  )
  .refine((b) => b.text.trim() !== "" || (b.attachments?.length ?? 0) > 0, {
    message: "invalid-text",
  });

export type CreateChatInput = z.infer<typeof createChatSchema>;
