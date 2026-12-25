import { z } from "zod";
const SESSION_ID_MAX = 256;
const invalid = { error: "unknown-attachment" };
export const attachmentParams = z.object(
  {
    sessionId: z
      .string(invalid)
      .regex(/^[a-zA-Z0-9:_-]+$/, invalid)
      .refine((value) => value.length <= SESSION_ID_MAX, invalid),
    attachmentId: z.uuid(invalid),
  },
  invalid,
);
