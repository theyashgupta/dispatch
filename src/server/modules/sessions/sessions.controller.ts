import { Router } from "express";
import {
  httpErrorHandler,
  orFail,
  parseOrThrow,
} from "../../shared/http/index.js";
import { resumeParkedSession } from "./session-resume.service.js";
import { sessionParams } from "./dto/index.js";
import { parkSession } from "./session-park.service.js";

export const sessionsRouter = Router();

sessionsRouter.post("/cards/:id/session/park", async (req, res) => {
  const { id } = parseOrThrow(sessionParams, req.params);
  await orFail("park-failed", () => parkSession(id));
  res.json({ ok: true });
});

sessionsRouter.post("/cards/:id/session/resume", async (req, res) => {
  const { id } = parseOrThrow(sessionParams, req.params);
  await orFail("resume-failed", () => resumeParkedSession(id));
  res.json({ ok: true });
});

sessionsRouter.use(httpErrorHandler);
