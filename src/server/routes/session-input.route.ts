import { fileSearchHandlers } from "../modules/file-search/index.js";
import {
  stopCount,
  knownMessage,
  withMessageStorage,
} from "../modules/chat-queue/index.js";
import { resumeBeforeInput } from "../modules/sessions/index.js";
import { Router } from "express";
import { z } from "zod";
import {
  CARD_ID_MAX,
  SESSION_INPUT_MAX,
} from "../../shared/orchestrator-limits.js";
import { SESSION_ATTACHMENTS_MAX } from "../../shared/session-attachments.js";
import { ConflictError, NotFoundError } from "../shared/errors/index.js";
import { settleCardMove } from "../services/orchestration/session-account-apply.js";
import {
  cardCommandRoot,
  cardCommandList,
  userSendInput,
} from "../services/orchestration/session-input.js";
import { boardRepository } from "../store/board-repository.js";
import {
  httpErrorHandler,
  parseOrThrow,
  unknownFieldError,
} from "../shared/http/index.js";
import { sessionBodySchema } from "./cards-schemas.js";
import { canonicalCardParam } from "./parse-input.js";

const ATTACHMENT_NAME_INPUT_MAX = 255;

export const sessionInputRouter = Router({ caseSensitive: true });
sessionInputRouter.param("cardId", canonicalCardParam);

const sessionCardParamsSchema = z.object({
  cardId: z
    .string("invalid-card-id")
    .min(1, "invalid-card-id")
    .max(CARD_ID_MAX, "invalid-card-id"),
});

const attachmentSchema = z.strictObject(
  {
    name: z
      .string("invalid-attachment")
      .min(1, "invalid-attachment")
      .max(ATTACHMENT_NAME_INPUT_MAX, "invalid-attachment"),
    data: z.string("invalid-attachment"),
  },
  { error: "invalid-attachment" },
);

export const inputBodySchema = z
  .strictObject(
    {
      delivery: z.enum(["steer", "queue"], "invalid-delivery").optional(),
      id: z.uuid("invalid-id").optional(),
      text: z.string("invalid-text").max(SESSION_INPUT_MAX, "invalid-text"),
      attachments: z
        .array(attachmentSchema, "invalid-attachment")
        .max(SESSION_ATTACHMENTS_MAX, "invalid-attachment")
        .optional(),
    },
    { error: unknownFieldError("invalid-text") },
  )
  .refine((b) => b.text !== "" || (b.attachments?.length ?? 0) > 0, {
    message: "invalid-text",
  });

const cardInputBodySchema = inputBodySchema.safeExtend({
  sessionId: sessionBodySchema.shape.sessionId.optional(),
});

sessionInputRouter.post("/sessions/:cardId/input", async (req, res) => {
  const arrival = stopCount();
  const { cardId } = parseOrThrow(sessionCardParamsSchema, req.params);
  const card = boardRepository.getCard(cardId);
  if (!card) throw new NotFoundError("unknown-card");
  const active = card.sessions?.find((s) => s.id === card.activeSessionId);
  const body: unknown = req.body;
  const terminal = active?.runtime !== "stream" && active?.tmuxSession;
  const { text, attachments, id, sessionId, delivery } = parseOrThrow(
    cardInputBodySchema,
    terminal &&
      body &&
      typeof body === "object" &&
      "id" in body &&
      !z.uuid().safeParse(body.id).success
      ? { ...body, id: undefined }
      : body,
  );
  const target = sessionId ?? active?.id;
  if (id && target) {
    const result = knownMessage(id, target, cardId);
    if (result) {
      res.json({ result });
      return;
    }
  }
  if (sessionId !== undefined && sessionId !== card.activeSessionId)
    throw new ConflictError("session-changed");
  const messageId = active?.runtime === "stream" ? id : undefined;
  const result = await withMessageStorage(messageId, async () => {
    if (card.activeSessionId !== undefined) {
      await resumeBeforeInput(card);
      await settleCardMove(cardId, card.activeSessionId);
    }
    const settled = boardRepository.getCard(cardId);
    if (!settled) throw new NotFoundError("unknown-card");
    if (
      messageId &&
      (settled.activeSessionId !== active?.id ||
        !settled.sessions?.some(
          (s) => s.id === active?.id && s.runtime === "stream",
        ))
    ) {
      const receipt = target && knownMessage(messageId, target, cardId);
      if (receipt) return receipt;
      throw new ConflictError("session-changed");
    }
    return userSendInput(
      settled,
      text,
      attachments,
      messageId,
      sessionId,
      arrival,
      delivery,
    );
  });
  res.json({ result });
});

sessionInputRouter.get(
  "/sessions/:cardId/files",
  ...fileSearchHandlers((params) => {
    const { cardId } = parseOrThrow(sessionCardParamsSchema, params);
    const card = boardRepository.getCard(cardId);
    if (!card) throw new NotFoundError("unknown-card");
    return cardCommandRoot(card);
  }),
);

sessionInputRouter.get("/sessions/:cardId/commands", async (req, res) => {
  const { cardId } = parseOrThrow(sessionCardParamsSchema, req.params);
  const card = boardRepository.getCard(cardId);
  if (!card) throw new NotFoundError("unknown-card");
  res.status(200).json(await cardCommandList(card));
});

sessionInputRouter.use(httpErrorHandler);
