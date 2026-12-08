import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

const searchSchema = z.looseObject({
  split: z.string().optional().catch(undefined),
  dir: z.enum(["row", "column"]).optional().catch(undefined),
});

export const Route = createFileRoute("/boards/$key/")({
  pendingMs: 1000,
  validateSearch: (search) => searchSchema.parse(search),
});
