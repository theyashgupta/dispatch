import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

const searchSchema = z.looseObject({
  from: z.string().optional().catch(undefined),
  folder: z.string().optional().catch(undefined),
  model: z.string().optional().catch(undefined),
  effort: z.string().optional().catch(undefined),
  account: z.string().optional().catch(undefined),
});

export const Route = createFileRoute("/chat/{-$id}")({
  validateSearch: (search) => searchSchema.parse(search),
});
