import type { FileMention } from "../../shared/file-mentions.js";
import type { ChatCommandList } from "../../shared/chat-commands.js";
import { http, httpError } from "@/lib/http";
import { sessionPath, type ChatOwner } from "./transcript-api.js";

export async function getChatCommands(
  owner: ChatOwner,
): Promise<ChatCommandList> {
  const result = await http<ChatCommandList>(`${sessionPath(owner)}/commands`);
  if (!result.ok) throw httpError("getChatCommands", result);
  return result.data;
}

export async function getChatFiles(
  owner: ChatOwner,
  query: string,
  signal: AbortSignal,
): Promise<FileMention[]> {
  const result = await http<FileMention[]>(
    `${sessionPath(owner)}/files?q=${encodeURIComponent(query)}`,
    { signal },
  );
  if (!result.ok) throw httpError("getChatFiles", result);
  return result.data;
}
