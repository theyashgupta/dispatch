import { SERVER_VERSION_HEADER } from "../../../../shared/server-version.js";
import { readCurrentVersion } from "../../../services/orchestration/update.js";

/** Identify the running build on API responses, including early request failures. */
export function serverVersionHeader(
  req: { path: string },
  res: { set(name: string, value: string): unknown },
  next: () => void,
): void {
  if (/^\/api(?:\/|$)/i.test(req.path))
    res.set(SERVER_VERSION_HEADER, readCurrentVersion());
  next();
}
