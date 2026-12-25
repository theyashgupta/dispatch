import type { FileMention } from "../../shared/file-mentions.js";
import type { ChatCommandList } from "../../shared/chat-commands.js";
import { http, httpError } from "@/lib/http";
import { sessionPath, type ChatOwner } from "./transcript-api.js";

async function read<T>(
  name: string,
  url: string,
  parent?: AbortSignal,
): Promise<T> {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), 8000);
  const signal = parent
    ? AbortSignal.any([parent, timeout.signal])
    : timeout.signal;
  try {
    const result = await http<T>(url, { signal });
    if (!result.ok) throw httpError(name, result);
    return result.data;
  } finally {
    clearTimeout(timer);
  }
}

export function getChatCommands(owner: ChatOwner, signal?: AbortSignal) {
  return read<ChatCommandList>(
    "getChatCommands",
    `${sessionPath(owner)}/commands`,
    signal,
  );
}

export function getChatFiles(
  owner: ChatOwner,
  query: string,
  signal: AbortSignal,
) {
  return read<FileMention[]>(
    "getChatFiles",
    `${sessionPath(owner)}/files?q=${encodeURIComponent(query)}`,
    signal,
  );
}
