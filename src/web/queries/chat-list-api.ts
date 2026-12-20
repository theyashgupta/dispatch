import type { ChatSummary } from "../../shared/chats.js";
import { http, httpError } from "@/lib/http";

/** List the chats, pinned first, then the newest message first: GET /api/chats. */
export async function listChats(): Promise<ChatSummary[]> {
  const result = await http<ChatSummary[]>("/api/chats");
  if (!result.ok) throw httpError("listChats", result);
  return result.data;
}
