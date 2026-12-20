import { Router } from "express";
import { httpErrorHandler, parseOrThrow } from "../shared/http/index.js";
import { z } from "zod";
import {
  getOrchestrationConfig,
  markOnboardingDone,
  updateLinearApiKey,
} from "../shared/config/index.js";
import {
  installArgv,
  probePreflight,
  runInstall,
} from "../services/infra/preflight.js";
import {
  rebuildSources,
  testLinearConnection,
} from "../adapters/source-gateway.js";
import { startEnabledPollers } from "../adapters/poller.js";
import { invalidateWorkflow } from "../services/orchestration/linear-outbound.js";
import {
  ConflictError,
  InternalError,
  UpstreamError,
  ValidationError,
} from "../shared/errors/index.js";

/** The key is never logged or echoed back. See docs/adr/setup-checks.md. */
export const setupRouter = Router();

const installSchema = z.object(
  {
    target: z
      .string("not-installable")
      .refine((target) => installArgv(target) != null, "not-installable"),
  },
  "not-installable",
);

const apiKeySchema = z.object(
  {
    apiKey: z.string("apiKey is required").trim().min(1, "apiKey is required"),
  },
  "apiKey is required",
);

setupRouter.get("/setup", async (_req, res) => {
  const config = getOrchestrationConfig();
  const needsKey = !config?.linearApiKey;
  const report = await probePreflight();
  res.status(200).json({
    needsKey,
    onboardingDone: config?.onboardingDone === true,
    prerequisites: report.binaries,
    node: report.node,
    storage: report.storage,
  });
});

setupRouter.post("/setup/onboarding-done", (_req, res) => {
  markOnboardingDone();
  res.status(204).end();
});

setupRouter.post("/setup/install", async (req, res) => {
  const { target } = parseOrThrow(installSchema, req.body);
  try {
    const { ok, command, status } = await runInstall(target, {
      interactive: false,
    });
    res.status(200).json({ ok, command, status });
  } catch {
    throw new InternalError("install-failed");
  }
});

setupRouter.post("/setup", async (req, res) => {
  if (getOrchestrationConfig()?.linearApiKey) {
    throw new ConflictError("already-configured");
  }
  const { apiKey } = parseOrThrow(apiKeySchema, req.body);
  let ok: boolean;
  try {
    ok = await testLinearConnection(apiKey);
  } catch {
    throw new UpstreamError("unreachable");
  }
  if (!ok) throw new ValidationError("rejected");
  updateLinearApiKey(apiKey);
  rebuildSources(getOrchestrationConfig()!);
  invalidateWorkflow();
  startEnabledPollers();
  res.status(200).json({ ok: true });
});

setupRouter.use(httpErrorHandler);
