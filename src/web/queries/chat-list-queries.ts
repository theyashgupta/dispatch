import { queryOptions, useQuery } from "@tanstack/react-query";
import type { ChatSummary } from "../../shared/chats.js";
import type { SupervisorState } from "../../shared/types.js";
import { listChats } from "./chat-list-api.js";

export const CHAT_LIST_POLL_MS = 2_000;

export const chatListKeys = {
  all: ["chats"] as const,
  list: ["chats", "list"] as const,
};

const CHANGING: ReadonlySet<SupervisorState> = new Set([
  "working",
  "permission_prompt",
  "needs_input",
]);

/**
 * Build the query options that list the chats, polled every 2 s while one works or waits for the user.
 *
 * @remarks The sidebar mounts this read on every page, so a failed read retries once and the list stays
 * hidden instead of retrying in a loop.
 */
export function chatListQueryOptions() {
  return queryOptions({
    queryKey: chatListKeys.list,
    queryFn: listChats,
    staleTime: 2_000,
    refetchOnWindowFocus: true,
    retry: 1,
    refetchInterval: (query) =>
      query.state.data?.some((c: ChatSummary) => CHANGING.has(c.state)) === true
        ? CHAT_LIST_POLL_MS
        : false,
  });
}

/** Read the chats list. */
export function useChatListQuery() {
  return useQuery(chatListQueryOptions());
}
