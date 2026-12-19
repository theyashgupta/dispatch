import { manualUpdate } from "../modules/updates/index.js";
import { Router } from "express";
import { httpErrorHandler } from "../shared/http/index.js";
import {
  checkForUpdate,
  detectInstallMode,
} from "../services/orchestration/update.js";
import {
  ConflictError,
  InternalError,
  ValidationError,
} from "../shared/errors/index.js";

/** POST `/update/run` takes zero request-controlled arguments. See docs/adr/setup-checks.md. */
export const updateRouter = Router();

updateRouter.get("/update", async (_req, res) => {
  const status = await checkForUpdate({ liveCheck: false });
  res.status(200).json(status);
});

updateRouter.post("/update/run", async (_req, res) => {
  if (detectInstallMode() !== "global") {
    throw new ValidationError("not-global-install");
  }
  try {
    const result = await manualUpdate();
    res.status(200).json(result);
  } catch (error) {
    if (error instanceof ConflictError) throw error;
    throw new InternalError("update-failed");
  }
});

updateRouter.use(httpErrorHandler);
