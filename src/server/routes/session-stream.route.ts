import { holdBody } from "../modules/chat-queue/index.js";
import { Router } from "express";
import { z } from "zod";
import { CARD_ID_MAX } from "../../shared/orchestrator-limits.js";
import {
  STREAM_ANSWER_MAX,
  STREAM_DENY_MESSAGE_MAX,
  type InterruptResult,
  type StreamStatus,
} from "../../shared/stream-session.js";
import type { Session } from "../../shared/types.js";
import {
  answerQuestion,
  releaseQuestion,
  withHeldQuestions,
} from "../modules/questions/index.js";
import { interruptCard } from "../modules/interrupt/index.js";
import { ConflictError, NotFoundError } from "../shared/errors/index.js";
import {
  answerStream,
  holdStream,
  streamStatus,
} from "../services/orchestration/stream-session.js";
import { boardRepository } from "../store/board-repository.js";
import {
  httpErrorHandler,
  parseOrThrow,
  requireUserFetch,
  unknownFieldError,
} from "../shared/http/index.js";
import { sessionBodySchema } from "./cards-schemas.js";
import { canonicalCardParam } from "./parse-input.js";

export const sessionStreamRouter = Router({ caseSensitive: true });
sessionStreamRouter.param("cardId", canonicalCardParam);

const cardId = z
  .string("invalid-card-id")
  .min(1, "invalid-card-id")
  .max(CARD_ID_MAX, "invalid-card-id");

const cardParamsSchema = z.object({ cardId });

export const requestIdSchema = z
  .string("invalid-request-id")
  .regex(/^(?:hook:)?[\w-]{1,128}$/, "invalid-request-id");

const requestParamsSchema = z.object({ cardId, requestId: requestIdSchema });

const QUESTION_MAX = 10_000;

const strict = { error: unknownFieldError("invalid-answer") };

export const answerSchema = z.discriminatedUnion(
  "choice",
  [
    z.strictObject({ choice: z.enum(["allow_once", "allow_session"]) }, strict),
    z.strictObject(
      {
        choice: z.literal("deny"),
        message: z
          .string("invalid-answer")
          .max(STREAM_DENY_MESSAGE_MAX, "invalid-answer")
          .optional(),
      },
      strict,
    ),
    z.strictObject(
      {
        choice: z.literal("answer"),
        answers: z
          .record(
            z.string("invalid-answer").max(QUESTION_MAX, "invalid-answer"),
            z
              .string("invalid-answer")
              .min(1, "invalid-answer")
              .max(STREAM_ANSWER_MAX, "invalid-answer"),
            "invalid-answer",
          )
          .refine((a) => Object.keys(a).length <= 16, "invalid-answer"),
      },
      strict,
    ),
  ],
  { error: () => "invalid-answer" },
);

const HELD_ID = /^hook:/;

const TERMINAL_STATUS: StreamStatus = {
  alive: true,
  turn: "idle",
  queued: 0,
  requests: [],
  terminal: true,
  notice: null,
  unsent: null,
};

function chatSession(
  id: string,
  sessionId?: string,
  allowInactive = false,
): Session {
  const card = boardRepository.getCard(id);
  if (!card) throw new NotFoundError("unknown-card");
  if (
    !allowInactive &&
    sessionId !== undefined &&
    sessionId !== card.activeSessionId
  )
    throw new ConflictError("session-changed");
  const session = card.sessions?.find(
    (s) => s.id === (sessionId ?? card.activeSessionId),
  );
  if (!session && sessionId !== undefined)
    throw new ConflictError("session-changed");
  if (!session || (session.runtime !== "stream" && !session.tmuxSession)) {
    throw new ConflictError("no-stream-session");
  }
  return session;
}

const cardAnswerBody = z.looseObject(
  { sessionId: sessionBodySchema.shape.sessionId.optional() },
  "invalid-answer",
);

sessionStreamRouter.get("/sessions/:cardId/stream", (req, res) => {
  const params = parseOrThrow(cardParamsSchema, req.params);
  const session = chatSession(params.cardId);
  const status =
    session.runtime === "stream"
      ? { ...streamStatus(params.cardId, session.id), sessionId: session.id }
      : TERMINAL_STATUS;
  res.status(200).json(withHeldQuestions(session.id, status));
});

sessionStreamRouter.post(
  "/sessions/:cardId/stream/requests/:requestId",
  requireUserFetch,
  async (req, res) => {
    const { cardId, requestId } = parseOrThrow(requestParamsSchema, req.params);
    const held = HELD_ID.test(requestId);
    const { sessionId, ...body } = parseOrThrow(cardAnswerBody, req.body);
    const session = chatSession(cardId, sessionId, true);
    if (!held && session.runtime !== "stream")
      throw new ConflictError("no-stream-session");
    const answer = parseOrThrow(answerSchema, body);
    if (held) await answerQuestion(session.id, requestId, answer);
    else await answerStream(cardId, session.id, requestId, answer);
    res.status(204).end();
  },
);

sessionStreamRouter.post(
  "/sessions/:cardId/stream/requests/:requestId/release",
  requireUserFetch,
  (req, res) => {
    const params = parseOrThrow(requestParamsSchema, req.params);
    releaseQuestion(chatSession(params.cardId).id, params.requestId);
    res.status(204).end();
  },
);

const interruptSchema = sessionBodySchema.partial().optional();

sessionStreamRouter.post(
  "/sessions/:cardId/stream/interrupt",
  requireUserFetch,
  async (req, res) => {
    const params = parseOrThrow(cardParamsSchema, req.params);
    const target = parseOrThrow(interruptSchema, req.body);
    const input = parseOrThrow(holdBody, req.body ?? {});
    const card = boardRepository.getCard(params.cardId);
    if (!card) throw new NotFoundError("unknown-card");
    if (
      input.force &&
      (card.activeSessionId !== input.sessionId ||
        !card.sessions?.some(
          (s) =>
            s.id === input.sessionId &&
            (s.runtime === "stream" || s.tmuxSession),
        ))
    ) {
      res.json({ stopped: false, restoreText: null });
      return;
    }
    const session = chatSession(params.cardId, target?.sessionId);
    const holdId =
      session.runtime === "stream" && !input.force ? input.holdId : undefined;
    const checkSession = () => {
      if (chatSession(card.id, session.id).runtime !== session.runtime)
        throw new ConflictError("session-changed");
    };
    const body: InterruptResult = holdId
      ? holdStream(card.id, session.id, holdId)
      : await interruptCard(
          card,
          session,
          checkSession,
          input.force ? input.runId : undefined,
        );
    res.status(200).json(body);
  },
);

sessionStreamRouter.use(httpErrorHandler);
