import type { CodexAccount } from "../../../../shared/types.js";
import { http } from "@/lib/http";

export async function readCodex(recheck: boolean): Promise<CodexAccount> {
  const failed: CodexAccount = { state: "error", version: null };
  try {
    const result = await http<CodexAccount>(
      recheck ? "/api/providers/codex/recheck" : "/api/providers/codex/account",
      { method: recheck ? "POST" : "GET" },
    );
    return result.ok && result.data?.state ? result.data : failed;
  } catch {
    return failed;
  }
}
