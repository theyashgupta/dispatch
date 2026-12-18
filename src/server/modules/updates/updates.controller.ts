import { InternalError } from "../../shared/errors/index.js";
import { Router } from "express";
import { httpErrorHandler, parseOrThrow } from "../../shared/http/index.js";
import { updateModeBodySchema } from "./dto/index.js";
import { settings, saveSettings } from "./updates.service.js";

export const updatesRouter = Router();

updatesRouter.get("/update/settings", (_req, res) => {
  res.json(settings());
});

updatesRouter.put("/update/settings", (req, res) => {
  const { updateMode } = parseOrThrow(updateModeBodySchema, req.body);
  try {
    res.json(saveSettings(updateMode));
  } catch {
    throw new InternalError("update-settings-failed");
  }
});

updatesRouter.use(httpErrorHandler);
