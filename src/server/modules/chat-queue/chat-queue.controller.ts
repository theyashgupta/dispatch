import { Router } from "express";
import {
  requireUserFetch,
  parseOrThrow,
  httpErrorHandler,
} from "../../shared/http/index.js";
import {
  ownerQuery,
  messageParams,
  revisionBody,
  editBody,
  releaseBody,
  type QueueCommandResponse,
  type QueueListResponse,
  type ReleaseResponse,
} from "./dto/index.js";
import {
  messageState,
  listQueue,
  editMessage,
  removeMessage,
  sendNow,
  release,
} from "./chat-queue.service.js";
export const queueRouter = Router();
queueRouter.get("/queue", requireUserFetch, (req, res) => {
  res.json({
    rows: listQueue(parseOrThrow(ownerQuery, req.query).owner),
  } satisfies QueueListResponse);
});
queueRouter.get("/queue/:id", requireUserFetch, (req, res) => {
  const { id } = parseOrThrow(messageParams, req.params);
  res.json({ state: messageState(id) } satisfies QueueCommandResponse);
});
queueRouter.patch("/queue/:id", requireUserFetch, async (req, res) => {
  const { id } = parseOrThrow(messageParams, req.params);
  const { text, rev } = parseOrThrow(editBody, req.body);
  res.json({
    state: await editMessage(id, text, rev),
  } satisfies QueueCommandResponse);
});
queueRouter.delete("/queue/:id", requireUserFetch, (req, res) => {
  res.json({
    state: removeMessage(parseOrThrow(messageParams, req.params).id),
  } satisfies QueueCommandResponse);
});
queueRouter.post("/queue/:id/send", requireUserFetch, async (req, res) => {
  const { id } = parseOrThrow(messageParams, req.params);
  const { rev } = parseOrThrow(revisionBody, req.body);
  res.json({ state: await sendNow(id, rev) } satisfies QueueCommandResponse);
});
queueRouter.post("/queue/release", requireUserFetch, async (req, res) => {
  const { sessionId, holdId } = parseOrThrow(releaseBody, req.body);
  await release(sessionId, holdId);
  res.json({ ok: true } satisfies ReleaseResponse);
});
queueRouter.use(httpErrorHandler);
