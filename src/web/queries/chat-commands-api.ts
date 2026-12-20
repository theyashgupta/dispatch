import type { CommandItem } from "../../shared/chat-commands.js";
import { http, httpError } from "@/lib/http";
import { sessionPath, type ChatOwner } from "./transcript-api.js";

/** Read the slash commands of a chat owner's session: GET <owner path>/commands. */
export async function getChatCommands(
  owner: ChatOwner,
): Promise<{ commands: CommandItem[] }> {
  const result = await http<{ commands: CommandItem[] }>(
    `${sessionPath(owner)}/commands`,
  );
  if (!result.ok) throw httpError("getChatCommands", result);
  return result.data;
}
