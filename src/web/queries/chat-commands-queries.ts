import { useCallback } from "react";
import type { FileSearch } from "../../shared/file-mentions.js";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { BUILTIN_COMMANDS } from "../../shared/chat-commands.js";
import { getChatCommands, getChatFiles } from "./chat-commands-api.js";
import { sessionPath, type ChatOwner } from "./transcript-api.js";

export const chatCommandsKeys = {
  list: (owner: ChatOwner, sessionId?: string) =>
    ["chat-commands", sessionPath(owner), sessionId] as const,
};

export function chatCommandsQueryOptions(owner: ChatOwner, sessionId?: string) {
  return queryOptions({
    queryKey: chatCommandsKeys.list(owner, sessionId),
    queryFn: ({ signal }) => getChatCommands(owner, signal),
    networkMode: "always",
    staleTime: 60_000,
    retry: 1,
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
  sessionId: string | undefined,
) {
  const client = useQueryClient();
  const searchFiles = useCallback<FileSearch>(
    (text, signal) =>
      client.fetchQuery({
        queryKey: ["chat-files", sessionPath(owner), sessionId, text],
        queryFn: () => getChatFiles(owner, text, signal),
        networkMode: "always",
        retry: false,
        staleTime: 0,
        gcTime: 0,
      }),
    [client, owner, sessionId],
  );
  const query = useQuery({
    ...chatCommandsQueryOptions(owner, sessionId),
    enabled: shown,
  });
  return {
    searchFiles,
    commands: query.data?.commands ?? BUILTIN_COMMANDS,
    capabilities:
      query.data?.capabilities ??
      (query.isFetching && !query.isFetched && query.failureCount === 0
        ? undefined
        : { readsFileMentions: false }),
  };
}
