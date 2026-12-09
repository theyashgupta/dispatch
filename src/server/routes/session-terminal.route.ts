import { Router } from "express";
import { z } from "zod";
import { CARD_ID_MAX } from "../../shared/orchestrator-limits.js";
import { NotFoundError } from "../services/domain/errors.js";
import {
  continueInTerminal,
  returnToChat,
} from "../services/orchestration/stream-terminal.js";
import { boardRepository } from "../store/board-repository.js";
import { httpErrorHandler } from "./error-handler.js";
import { parseOrThrow } from "./parse-input.js";

export const sessionTerminalRouter = Router({ caseSensitive: true });

const paramsSchema = z.object({
  cardId: z
    .string("invalid-card-id")
    .min(1, "invalid-card-id")
    .max(CARD_ID_MAX, "invalid-card-id"),
});

function cardIdOf(params: unknown): string {
  const { cardId } = parseOrThrow(paramsSchema, params);
  if (!boardRepository.getCard(cardId)) throw new NotFoundError("unknown-card");
  return cardId;
}

sessionTerminalRouter.post(
  "/sessions/:cardId/stream/terminal",
  async (req, res) => {
    await continueInTerminal(cardIdOf(req.params));
    res.status(204).end();
  },
);

sessionTerminalRouter.delete(
  "/sessions/:cardId/stream/terminal",
  async (req, res) => {
    await returnToChat(cardIdOf(req.params));
    res.status(204).end();
  },
);

sessionTerminalRouter.use(httpErrorHandler);
