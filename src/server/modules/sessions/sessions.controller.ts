import { Router } from "express";
import {
  httpErrorHandler,
  orFail,
  parseOrThrow,
} from "../../shared/http/index.js";
import { parkParams } from "./dto/index.js";
import { parkSession } from "./session-park.service.js";

export const sessionsRouter = Router();

sessionsRouter.post("/cards/:id/session/park", async (req, res) => {
  const { id } = parseOrThrow(parkParams, req.params);
  await orFail("park-failed", () => parkSession(id));
  res.json({ ok: true });
});

sessionsRouter.use(httpErrorHandler);
