import { http, type ApiResult } from "@/lib/http";

/**
 * Ask the server to poll one source now.
 *
 * @remarks The poll result arrives over SSE like any scheduled poll.
 */
export async function pollSource(id: string): Promise<void> {
  let result: ApiResult<unknown>;
  try {
    result = await http(`/api/sources/${encodeURIComponent(id)}/poll`, {
      method: "POST",
    });
  } catch {
    throw new Error("server unreachable");
  }
  if (!result.ok) {
    throw new Error(result.error ?? `poll failed (${result.status})`);
  }
}
