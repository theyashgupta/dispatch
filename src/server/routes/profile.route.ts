import { Router } from "express";
import {
  httpErrorHandler,
  parseOrThrow,
  fromResult,
} from "../shared/http/index.js";
import {
  getOrchestrationConfig,
  updateProfile,
} from "../shared/config/index.js";
import { parseProfile } from "../../shared/profile.js";

/** The profile lives only in config and on these two routes. See docs/adr/board-secrets.md. */
export const profileRouter = Router();

const profileSchema = fromResult(parseProfile);

profileRouter.get("/config/profile", (_req, res) => {
  res.status(200).json(getOrchestrationConfig()?.profile ?? {});
});

profileRouter.put("/config/profile", (req, res) => {
  const profile = parseOrThrow(profileSchema, req.body);
  updateProfile(profile);
  res.status(200).json(profile);
});

profileRouter.use(httpErrorHandler);
