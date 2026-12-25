import { cleanUploadName } from "../../../../shared/session-attachments.js";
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

const NAME_MAX = 255;
const badName = "invalid-attachment";
export const uploadQuery = z.strictObject(
  {
    name: z
      .string(badName)
      .transform(cleanUploadName)
      .refine((name) => name.length <= NAME_MAX && name.length > 0, badName),
  },
  badName,
);

export const uploadParams = z.object({
  id: z.string(badName).regex(/^[a-f0-9]{32}$/, badName),
});
