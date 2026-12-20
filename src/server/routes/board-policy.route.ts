import { Router } from "express";
import { z } from "zod";
import { isLoopModel } from "../../shared/orchestrator-models.js";
import {
  CROSS_SESSION_INBOUND_VALUES,
  DEFAULT_CLAUDE_ACCOUNT_ID,
} from "../../shared/types.js";
import { isAccountId } from "../services/orchestration/claude-accounts.js";
import { setBoardPolicy } from "../services/orchestration/boards.js";
import { parseBoardKeyParam } from "./boards-schemas.js";
import {
  httpErrorHandler,
  parseOrThrow,
  unknownFieldError,
} from "../shared/http/index.js";

export const boardPolicyRouter = Router({ caseSensitive: true });

/** An integer field in a range, refused with `invalid-<field>`. */
const whole = (field: string, min: number, max: number) =>
  z
    .number(`invalid-${field}`)
    .int(`invalid-${field}`)
    .min(min, `invalid-${field}`)
    .max(max, `invalid-${field}`);

/**
 * The body of a board policy save.
 *
 * @remarks
 * The loop model is checked against the shared list. The number ranges match the policy form and the user guide.
 */
const policyBodySchema = z
  .strictObject(
    {
      concurrencyCap: whole("concurrencyCap", 1, 10),
      loopModel: z
        .string("invalid-loopModel")
        .refine(isLoopModel, "invalid-loopModel")
        .nullable(),
      handoffPercent: whole("handoffPercent", 10, 95),
      handoffHardPercent: whole("handoffHardPercent", 1, 100),
      usageLimit: z.enum(["wait", "stop"], "invalid-usageLimit"),
      budgetPerGroup: z
        .number("invalid-budgetPerGroup")
        .positive("invalid-budgetPerGroup")
        .max(100_000, "invalid-budgetPerGroup")
        .nullable(),
      budgetWarnPercent: whole("budgetWarnPercent", 1, 99).optional(),
      supervisor: z.enum(["on", "off"], "invalid-supervisor"),
      groupPlaybook: z
        .string("invalid-groupPlaybook")
        .min(1, "invalid-groupPlaybook")
        .refine((s) => s.length <= 200, "invalid-groupPlaybook")
        .nullable()
        .optional(),
      crossSessionInbound: z
        .enum(CROSS_SESSION_INBOUND_VALUES, "invalid-crossSessionInbound")
        .nullable()
        .optional(),
      memoryFloorMb: whole("memoryFloorMb", 0, 65536).optional(),
      swapCeilingMb: whole("swapCeilingMb", 256, 65536).optional(),
      repoHooks: z.boolean("invalid-repoHooks").optional(),
      sessionRuntime: z
        .enum(["tmux", "stream"], "invalid-sessionRuntime")
        .optional(),
      defaultAccountId: z
        .string("invalid-defaultAccountId")
        .refine(
          (id) => id === DEFAULT_CLAUDE_ACCOUNT_ID || isAccountId(id),
          "invalid-defaultAccountId",
        )
        .nullable()
        .optional(),
    },
    { error: unknownFieldError("invalid-policy") },
  )
  .refine((p) => p.handoffHardPercent > p.handoffPercent, {
    message: "hard-below-handoff",
    path: ["handoffHardPercent"],
  });

boardPolicyRouter.put("/boards/:key/policy", async (req, res) => {
  const key = parseBoardKeyParam(req.params.key);
  const body = parseOrThrow(policyBodySchema, req.body);
  res.status(200).json({ board: await setBoardPolicy(key, body) });
});

boardPolicyRouter.use(httpErrorHandler);
