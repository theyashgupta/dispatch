import { z } from "zod";

const MAX_CARD_ID = 256;
const INVALID_ID = "invalid-card-id";

export const sessionParams = z.object(
  {
    id: z.string(INVALID_ID).min(1, INVALID_ID).max(MAX_CARD_ID, INVALID_ID),
  },
  INVALID_ID,
);
