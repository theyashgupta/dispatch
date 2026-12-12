import { Router } from "express";
import {
  ConflictError,
  HttpError,
  UpstreamError,
} from "../../shared/errors/index.js";
import { AskError, answerAsk } from "./ask.service.js";
import { httpErrorHandler, parseOrThrow } from "../../shared/http/index.js";
import { askSchema, type AskResponse } from "./dto/index.js";

export const askRouter = Router();

let askInFlight = false;

askRouter.post("/ask", async (req, res) => {
  const request = parseOrThrow(askSchema, req.body);
  if (askInFlight) throw new ConflictError("ask-in-progress");
  askInFlight = true;
  const controller = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) controller.abort();
  });
  try {
    const answer = await answerAsk(request, controller.signal);
    if (controller.signal.aborted) return;
    res.status(200).json({ answer } satisfies AskResponse);
  } catch (err) {
    if (controller.signal.aborted) return;
    const kind = err instanceof AskError ? err.kind : "exit";
    console.error("[ask] failed:", kind);
    if (kind === "timeout") throw new HttpError(504, "ask-timeout");
    throw new UpstreamError("ask-failed");
  } finally {
    askInFlight = false;
  }
});

askRouter.use(httpErrorHandler);
