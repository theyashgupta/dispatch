import { Router, type Request, type Response } from "express";
import { z } from "zod";
import type { SessionActivity } from "../../shared/session-activity.js";
import {
  liveChatId,
  subscribeChat,
  currentActivity,
  subscribeActivity,
} from "../shared/session-activity.js";
import { CARD_ID_MAX } from "../../shared/orchestrator-limits.js";
import {
  TRANSCRIPT_PAGE_DEFAULT,
  TRANSCRIPT_PAGE_MAX,
} from "../../shared/transcript-events.js";
import { NotFoundError } from "../shared/errors/index.js";
import {
  assertTranscriptProvider,
  subscribeTranscript,
  transcriptPage,
  type TranscriptFrame,
} from "../services/orchestration/session-transcript.js";
import { boardRepository } from "../store/board-repository.js";
import {
  httpErrorHandler,
  parseOrThrow,
  intText,
  unknownFieldError,
} from "../shared/http/index.js";
import { canonicalCardParam } from "./parse-input.js";

export const sessionTranscriptRouter = Router({ caseSensitive: true });
sessionTranscriptRouter.param("cardId", canonicalCardParam);

const KEEPALIVE_MS = 15_000;

export const transcriptStreamLimits = { bufferBytes: 1024 * 1024 };

const cardParamsSchema = z.object({
  cardId: z
    .string("invalid-card-id")
    .min(1, "invalid-card-id")
    .max(CARD_ID_MAX, "invalid-card-id"),
});

export const pageQuerySchema = z.strictObject(
  {
    before: intText("invalid-before").optional(),
    limit: intText("invalid-limit")
      .refine((n) => n >= 1 && n <= TRANSCRIPT_PAGE_MAX, "invalid-limit")
      .default(TRANSCRIPT_PAGE_DEFAULT),
  },
  { error: unknownFieldError("invalid-query") },
);

const generationSchema = z
  .string("invalid-generation")
  .regex(/^[\w-]{1,64}$/, "invalid-generation");

const streamQuerySchema = z.strictObject(
  {
    generation: generationSchema,
    since: intText("invalid-since").default(0),
  },
  { error: unknownFieldError("invalid-query") },
);

const lastEventIdSchema = z
  .string("invalid-last-event-id")
  .regex(/^[\w-]{1,64}:\d{1,15}$/, "invalid-last-event-id")
  .transform((raw) => {
    const at = raw.lastIndexOf(":");
    return { generation: raw.slice(0, at), since: Number(raw.slice(at + 1)) };
  });

function safeWrite(res: Response, payload: string): boolean {
  if (res.destroyed || res.writableEnded) return false;
  res.write(payload);
  return true;
}

/**
 * Serialize a transcript frame.
 *
 * @remarks A named SSE event whose id is `<generation>:<rev>`.
 */
function sseFrame(frame: TranscriptFrame): string {
  if (frame.kind === "delta") {
    const { generation, rev } = frame.delta;
    return `id: ${generation}:${rev}\nevent: delta\ndata: ${JSON.stringify(frame.delta)}\n\n`;
  }
  if (frame.kind === "end") return "event: end\ndata: 1\n\n";
  const { generation, rev } = frame;
  return `id: ${generation}:${rev}\nevent: reset\ndata: ${JSON.stringify({ generation, rev })}\n\n`;
}

function guardedWrite(res: Response, payload: string): boolean {
  if (res.writableLength > transcriptStreamLimits.bufferBytes) {
    res.destroy();
    return false;
  }
  return safeWrite(res, payload);
}

/**
 * Write a frame to a stream and report whether the stream stays open.
 *
 * @remarks An end frame closes the stream. A client still holding more than `bufferBytes` unsent from earlier frames is dropped, and its EventSource reconnects with Last-Event-ID, which resyncs it from its cursor.
 */
function sendFrame(res: Response, frame: TranscriptFrame): boolean {
  if (!guardedWrite(res, sseFrame(frame))) return false;
  if (frame.kind === "end") {
    res.end();
    return false;
  }
  return true;
}

sessionTranscriptRouter.get(
  "/sessions/:cardId/transcript",
  async (req, res) => {
    const { cardId } = parseOrThrow(cardParamsSchema, req.params);
    const card = boardRepository.getCard(cardId);
    if (!card) throw new NotFoundError("unknown-card");
    const { before, limit } = parseOrThrow(pageQuerySchema, req.query);
    res.status(200).json(await transcriptPage(card, { before, limit }));
  },
);

export function serveTranscriptStream(
  req: Request,
  res: Response,
  key: string,
  chatKey = key,
): void {
  const header = req.get("last-event-id");
  const cursor =
    header === undefined
      ? parseOrThrow(streamQuerySchema, req.query)
      : parseOrThrow(lastEventIdSchema, header);

  assertTranscriptProvider(key);
  res.on("error", () => {});
  res.status(200).set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();

  const sendActivity = (activity: SessionActivity): void => {
    if (
      !guardedWrite(
        res,
        `event: activity\ndata: ${JSON.stringify(activity)}\n\n`,
      )
    )
      close();
  };
  let stop = (): void => {};
  const close = (): void => {
    clearInterval(keepAlive);
    stop();
  };
  const keepAlive = setInterval(() => {
    if (!safeWrite(res, "event: ping\ndata: 1\n\n")) close();
  }, KEEPALIVE_MS);
  stop = subscribeTranscript(key, cursor, (frame) => {
    if (!sendFrame(res, frame)) close();
  });
  if (
    !guardedWrite(
      res,
      `event: chat-live\ndata: ${JSON.stringify(liveChatId(chatKey))}\n\n`,
    )
  )
    close();
  const offChat = subscribeChat(chatKey, (event) => {
    if (!guardedWrite(res, `event: chat\ndata: ${JSON.stringify(event)}\n\n`))
      close();
  });
  const offActivity = subscribeActivity(key, sendActivity);
  sendActivity(
    currentActivity(key) ?? { items: [], at: new Date().toISOString() },
  );
  res.on("close", () => {
    offChat();
    offActivity();
    close();
  });
}

sessionTranscriptRouter.get(
  "/sessions/:cardId/transcript/stream",
  (req, res) => {
    const { cardId } = parseOrThrow(cardParamsSchema, req.params);
    const card = boardRepository.getCard(cardId);
    if (!card) throw new NotFoundError("unknown-card");
    serveTranscriptStream(req, res, cardId, card.activeSessionId ?? cardId);
  },
);

sessionTranscriptRouter.use(httpErrorHandler);
