import { Router } from "express";
import { orFail, httpErrorHandler } from "../../shared/http/index.js";
import {
  readCodexAccount,
  listProviders,
  listProviderModels,
} from "./provider-status.service.js";
export const providersRouter = Router();
providersRouter.get("/providers", async (_req, res) => {
  res.json(await orFail("provider-read-failed", listProviders));
});
providersRouter.get("/providers/models", async (_req, res) => {
  res.json(await orFail("provider-read-failed", listProviderModels));
});
providersRouter.get("/providers/codex/account", async (_req, res) => {
  res.json(await orFail("provider-read-failed", () => readCodexAccount(false)));
});
providersRouter.post("/providers/codex/recheck", async (_req, res) => {
  res.json(await orFail("provider-read-failed", () => readCodexAccount(true)));
});
providersRouter.use(httpErrorHandler);
