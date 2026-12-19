import { Router, type Request, type Response } from "express";
import { resolveHookToken } from "../services/orchestration/hook-tokens.js";
import { applyHookEvent } from "../services/orchestration/hook-events.js";
import { HttpError } from "../shared/errors/index.js";
import { httpErrorHandler } from "../shared/http/index.js";

export const hooksRouter = Router();

/**
 * Token-gated hook ingestion for POST /hook/claude: the x-dispatch-token header IS the auth
 * (any local process can reach the loopback port), and card AND session identity derive
 * exclusively from the token registry — ids claimed in the body are ignored, so a valid token
 * minted for one session can never move another. A timing-safe compare is deliberately
 * not layered on the Map lookup: loopback-only reach plus a 256-bit random token makes a timing
 * oracle irrelevant on this single-user machine (accepted in the phase threat register). Unknown
 * events fall through to 204 so future CLI additions stay no-ops. Rejections propagate to
 * Express 5 error middleware. Never logs tokens, payloads, or message content.
 * @see docs/ARCHITECTURE.md#hooks-status-channel
 */
async function handleHookEvent(req: Request, res: Response): Promise<void> {
  const token = req.headers["x-dispatch-token"];
  const entry =
    typeof token === "string" && token.length > 0
      ? resolveHookToken(token)
      : undefined;
  if (!entry) throw new HttpError(401, "invalid hook token");
  await applyHookEvent(entry.cardId, entry.sessionId, req.body);
  res.status(204).end();
}

hooksRouter.post("/hook/claude", handleHookEvent);

hooksRouter.use(httpErrorHandler);
