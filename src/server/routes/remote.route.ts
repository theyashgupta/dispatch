import { Router } from "express";
import { HttpError } from "../shared/errors/index.js";
import { httpErrorHandler } from "../shared/http/index.js";
import { getHooksRuntime } from "../shared/config/index.js";
import {
  disableTunnel,
  enableTunnel,
  getTunnelState,
} from "../services/orchestration/tunnel.js";

/** Neither mutating route takes request-controlled input. See docs/adr/remote-entry.md. */
export const remoteRouter = Router();

remoteRouter.post("/remote/enable", (_req, res) => {
  const port = getHooksRuntime()?.port;
  if (port == null) throw new HttpError(503, "server not ready");
  void enableTunnel(port);
  res.status(202).json(getTunnelState());
});

remoteRouter.post("/remote/disable", (_req, res) => {
  disableTunnel();
  res.status(200).json(getTunnelState());
});

remoteRouter.get("/remote", (_req, res) => {
  res.status(200).json(getTunnelState());
});

remoteRouter.use(httpErrorHandler);
