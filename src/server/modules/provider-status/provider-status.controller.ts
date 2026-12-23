import { Router } from "express";
import { orFail, httpErrorHandler } from "../../shared/http/index.js";
import { listProviders } from "./provider-status.service.js";
export const providersRouter = Router();
providersRouter.get("/providers", async (_req, res) => {
  res.json(await orFail("provider-read-failed", listProviders));
});
providersRouter.use(httpErrorHandler);
