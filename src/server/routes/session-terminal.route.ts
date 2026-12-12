import { Router } from "express";
import { z } from "zod";
import { CARD_ID_MAX } from "../../shared/orchestrator-limits.js";
import { NotFoundError } from "../shared/errors/index.js";
import {
  chatMoveCandidates,
  moveCardsToChat,
  moveToChat,
} from "../services/orchestration/move-to-chat.js";
import {
  continueInTerminal,
  returnToChat,
} from "../services/orchestration/stream-terminal.js";
import { boardRepository } from "../store/board-repository.js";
import { parseBoardKeyParam } from "./boards-schemas.js";
import { httpErrorHandler, parseOrThrow } from "../shared/http/index.js";
import { canonicalCardParam } from "./parse-input.js";

export const sessionTerminalRouter = Router({ caseSensitive: true });
sessionTerminalRouter.param("cardId", canonicalCardParam);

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

const moveBodySchema = z.strictObject(
  { whenIdle: z.boolean("invalid-whenIdle").optional() },
  "invalid-body",
);

const boardMoveBodySchema = z.strictObject(
  {
    cardIds: z
      .array(
        z
          .string("invalid-card-id")
          .min(1, "invalid-card-id")
          .max(CARD_ID_MAX, "invalid-card-id"),
        "invalid-cardIds",
      )
      .max(500, "invalid-cardIds"),
  },
  "invalid-body",
);

sessionTerminalRouter.post(
  "/sessions/:cardId/move-to-chat",
  async (req, res) => {
    const cardId = cardIdOf(req.params);
    const { whenIdle } = parseOrThrow(moveBodySchema, req.body ?? {});
    const outcome = await moveToChat(cardId, { whenIdle });
    if (outcome === "queued") res.status(202).json({ queued: true });
    else res.status(204).end();
  },
);

sessionTerminalRouter.get("/boards/:boardKey/chat-moves", async (req, res) => {
  const sessions = await chatMoveCandidates(
    parseBoardKeyParam(req.params.boardKey),
  );
  res.json({ sessions });
});

sessionTerminalRouter.post("/boards/:boardKey/chat-moves", async (req, res) => {
  const boardKey = parseBoardKeyParam(req.params.boardKey);
  const { cardIds } = parseOrThrow(boardMoveBodySchema, req.body);
  res.json(await moveCardsToChat(boardKey, cardIds));
});

sessionTerminalRouter.use(httpErrorHandler);
