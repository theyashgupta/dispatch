import { z } from "zod";

const invalidMode = { error: "invalid-update-mode" };

export const updateModeBodySchema = z.object(
  { updateMode: z.enum(["tell", "idle", "off"], invalidMode) },
  invalidMode,
);
