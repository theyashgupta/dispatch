import { Router } from "express";
import { z } from "zod";
import { CARD_ID_MAX } from "../../shared/orchestrator-limits.js";
import { MODEL_VALUE, SESSION_EFFORTS } from "../../shared/session-model.js";
import { NotFoundError } from "../services/domain/errors.js";
import {
  sessionModelState,
  setSessionModel,
} from "../services/orchestration/session-model.js";
import { boardRepository } from "../store/board-repository.js";
import { httpErrorHandler } from "./error-handler.js";
import { canonicalCardParam, parseOrThrow } from "./parse-input.js";
import { unknownFieldError } from "./schema-primitives.js";

export const sessionModelRouter = Router({ caseSensitive: true });
sessionModelRouter.param("cardId", canonicalCardParam);

const cardParamsSchema = z.object({
  cardId: z
    .string("invalid-card-id")
    .min(1, "invalid-card-id")
    .max(CARD_ID_MAX, "invalid-card-id"),
});

export const choiceBodySchema = z
  .strictObject(
    {
      model: z
        .string("invalid-model")
        .regex(MODEL_VALUE, "invalid-model")
        .optional(),
      effort: z.enum(SESSION_EFFORTS, "invalid-effort").optional(),
    },
    { error: unknownFieldError("invalid-model-choice") },
  )
  .refine((b) => b.model !== undefined || b.effort !== undefined, {
    message: "invalid-model-choice",
  });

sessionModelRouter.get("/sessions/:cardId/model", (req, res) => {
  const { cardId } = parseOrThrow(cardParamsSchema, req.params);
  const card = boardRepository.getCard(cardId);
  if (!card) throw new NotFoundError("unknown-card");
  res.status(200).json(sessionModelState(card));
});

sessionModelRouter.post("/sessions/:cardId/model", async (req, res) => {
  const { cardId } = parseOrThrow(cardParamsSchema, req.params);
  const card = boardRepository.getCard(cardId);
  if (!card) throw new NotFoundError("unknown-card");
  const choice = parseOrThrow(choiceBodySchema, req.body);
  res.status(200).json({ result: await setSessionModel(card, choice) });
});

sessionModelRouter.use(httpErrorHandler);
