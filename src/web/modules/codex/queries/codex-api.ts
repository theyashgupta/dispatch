import type { CodexStatus } from "../../../../shared/codex-status.js";
import { http, httpError } from "@/lib/http";

/**
 * Read the Codex CLI status: GET /api/codex/status, or with `?refresh=1` when `refresh` is true.
 *
 * @remarks
 * The server answers 200 for every state, so a non-2xx is an unexpected failure and throws.
 */
export async function getCodexStatus(refresh: boolean): Promise<CodexStatus> {
  const result = await http<CodexStatus>(
    refresh ? "/api/codex/status?refresh=1" : "/api/codex/status",
  );
  if (!result.ok) {
    throw httpError("getCodexStatus", result);
  }
  return result.data;
}
