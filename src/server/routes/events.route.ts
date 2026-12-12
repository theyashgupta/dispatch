import { Router, type Request, type Response } from "express";
import {
  httpErrorHandler,
  parseOrThrow,
  intText,
} from "../shared/http/index.js";
import { z } from "zod";
import { boardRepository as store } from "../store/board-repository.js";
import { resolveBoard } from "../services/orchestration/boards.js";
import { maskStoredAccountRows } from "../services/orchestration/claude-account-ops.js";
import { parseBoardParam } from "./boards-schemas.js";

export const eventsRouter = Router();

const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 1000;

const querySchema = z.object(
  {
    cardId: z.string("invalid cardId").optional(),
    limit: z
      .string("invalid limit")
      .regex(/^\d+$/, "invalid limit")
      .transform(Number)
      .refine((n) => n >= 1 && n <= MAX_LIMIT, "limit out of range")
      .optional(),
    since: intText("invalid since").optional(),
  },
  "invalid cardId",
);

/**
 * REST event log at GET /api/events, newest-first, `?cardId=` scoped, `?limit=` clamped to [1,1000].
 *
 * @remarks With `?since=<id>` it answers the rows after that id, oldest first. A bodyless GET never reaches the shared body-parser JSON-400 middleware, so the query is
 * validated in-route and rejected with a clean JSON 400 BEFORE any store/DB call — a malformed
 * query can never fall through to a raw node:sqlite error rendered as an HTML 500.
 */
async function listEventsHandler(req: Request, res: Response): Promise<void> {
  const {
    cardId,
    limit = DEFAULT_LIMIT,
    since,
  } = parseOrThrow(querySchema, req.query);
  const { key } = resolveBoard(parseBoardParam(req.query));
  const events =
    since === undefined
      ? store.listEvents(key, cardId ?? null, limit)
      : store.listEventsSince(key, cardId ?? null, since, limit);
  res.status(200).json({ events: await maskStoredAccountRows(events) });
}

eventsRouter.get("/events", listEventsHandler);

eventsRouter.use(httpErrorHandler);
