import { Router } from "express";
import { httpErrorHandler, parseOrThrow } from "../../shared/http/index.js";
import {
  codexStatusQuerySchema,
  type CodexStatusResponse,
} from "./dto/index.js";
import { readCodexStatus } from "./codex.service.js";

export const codexRouter = Router();

codexRouter.get("/codex/status", async (req, res) => {
  const { refresh } = parseOrThrow(codexStatusQuerySchema, req.query);
  const status: CodexStatusResponse = await readCodexStatus({
    refresh: refresh === "1",
  });
  res.json(status);
});

codexRouter.use(httpErrorHandler);
