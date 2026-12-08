import { Router } from "express";
import { z } from "zod";
import {
  CARD_ID_MAX,
  SESSION_INPUT_MAX,
} from "../../shared/orchestrator-limits.js";
import { NotFoundError } from "../services/domain/errors.js";
import { userSendInput } from "../services/orchestration/session-input.js";
import { boardRepository } from "../store/board-repository.js";
import { httpErrorHandler } from "./error-handler.js";
import { parseOrThrow } from "./parse-input.js";
import { unknownFieldError } from "./schema-primitives.js";

export const sessionInputRouter = Router({ caseSensitive: true });

const sessionCardParamsSchema = z.object({
  cardId: z
    .string("invalid-card-id")
    .min(1, "invalid-card-id")
    .max(CARD_ID_MAX, "invalid-card-id"),
});

const inputBodySchema = z.strictObject(
  {
    text: z
      .string("invalid-text")
      .min(1, "invalid-text")
      .max(SESSION_INPUT_MAX, "invalid-text"),
  },
  { error: unknownFieldError("invalid-text") },
);

sessionInputRouter.post("/sessions/:cardId/input", async (req, res) => {
  const { cardId } = parseOrThrow(sessionCardParamsSchema, req.params);
  const card = boardRepository.getCard(cardId);
  if (!card) throw new NotFoundError("unknown-card");
  const { text } = parseOrThrow(inputBodySchema, req.body);
  res.status(200).json({ result: await userSendInput(card, text) });
});

sessionInputRouter.use(httpErrorHandler);
