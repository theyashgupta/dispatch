import { queryOptions, useQuery } from "@tanstack/react-query";
import {
  BUILTIN_COMMANDS,
  type CommandItem,
} from "../../shared/chat-commands.js";
import { getChatCommands } from "./chat-commands-api.js";
import { sessionPath, type ChatOwner } from "./transcript-api.js";

export const chatCommandsKeys = {
  list: (owner: ChatOwner) => ["chat-commands", sessionPath(owner)] as const,
};

export function chatCommandsQueryOptions(owner: ChatOwner) {
  return queryOptions({
    queryKey: chatCommandsKeys.list(owner),
    queryFn: () => getChatCommands(owner),
    staleTime: 60_000,
  });
}

/**
 * The slash commands of a chat owner, or the built-in list while the read loads or fails.
 *
 * @remarks The fallback keeps the menu and the refusal working when the server list is not there, and a
 * built-in command always has a server answer behind it.
 */
export function useChatCommands(
  owner: ChatOwner,
  shown: boolean,
): readonly CommandItem[] {
  const query = useQuery({
    ...chatCommandsQueryOptions(owner),
    enabled: shown,
  });
  return query.data?.commands ?? BUILTIN_COMMANDS;
}
