import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type {
  ChatSummary,
  CreateChatRequest,
} from "../../../../shared/chats.js";
import type { SupervisorState } from "../../../../shared/types.js";
import { chatMark } from "@/modules/chats/domain/chat-state";
import {
  createChat,
  getChat,
  listChats,
  type CreateChatResult,
} from "./chats-api.js";

export const CHATS_POLL_MS = 2_000;

export const chatsKeys = {
  all: ["chats"] as const,
  list: ["chats", "list"] as const,
  detail: (id: string) => ["chats", "detail", id] as const,
  firstSend: (id: string) => ["chats", "first-send", id] as const,
};

/** True when a chat state changes on its own, so its reads must poll. */
function polls(state: SupervisorState | undefined): boolean {
  return state !== undefined && chatMark(state) !== null;
}

/**
 * Build the query options that list the chats, polled every 2 s while one works or waits for the user.
 *
 * @remarks The sidebar mounts this read on every page, so a failed read retries once and the list stays
 * hidden instead of retrying in a loop.
 */
export function chatsQueryOptions() {
  return queryOptions({
    queryKey: chatsKeys.list,
    queryFn: listChats,
    staleTime: 2_000,
    refetchOnWindowFocus: true,
    retry: 1,
    refetchInterval: (query) =>
      query.state.data?.some((c: ChatSummary) => polls(c.state)) === true
        ? CHATS_POLL_MS
        : false,
  });
}

/** Read the chats list. */
export function useChatsQuery() {
  return useQuery(chatsQueryOptions());
}

/** Build the query options that read one chat, polled every 2 s while it works or waits for the user. */
export function chatQueryOptions(id: string) {
  return queryOptions({
    queryKey: chatsKeys.detail(id),
    queryFn: () => getChat(id),
    staleTime: 2_000,
    refetchOnWindowFocus: true,
    refetchInterval: (query) =>
      polls(query.state.data?.state) ? CHATS_POLL_MS : false,
  });
}

/** Read one chat. */
export function useChatQuery(id: string) {
  return useQuery(chatQueryOptions(id));
}

/** Read one chat and the list again, after a send or the end of a turn changed them. */
export function useRefreshChat() {
  const queryClient = useQueryClient();
  return (id: string) =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: chatsKeys.detail(id) }),
      queryClient.invalidateQueries({ queryKey: chatsKeys.list }),
    ]);
}

/**
 * Build the mutation options that make a chat and send its first message.
 *
 * @remarks An accepted chat goes into the detail cache, so the chat page opens with no second read,
 * and the list reads again so the sidebar shows it. The first message text goes into the cache too,
 * so the chat page can show it as a pending row until the transcript has it. A chat whose first send
 * failed gets no pending row, because the chat page puts the text back in the composer.
 */
export function createChatMutationOptions(queryClient: QueryClient) {
  return {
    mutationFn: (request: CreateChatRequest) => createChat(request),
    onSuccess: async (result: CreateChatResult, request: CreateChatRequest) => {
      if (!result.ok) return;
      queryClient.setQueryData(chatsKeys.detail(result.chat.id), result.chat);
      if (result.chat.firstSendFailed !== true) {
        queryClient.setQueryData(
          chatsKeys.firstSend(result.chat.id),
          request.text,
        );
      }
      await queryClient.invalidateQueries({ queryKey: chatsKeys.list });
    },
  };
}

/**
 * The first message of a chat that this page made, or null, and a call that forgets it.
 *
 * @remarks The chat page forgets it once the transcript has the message, so a later transcript
 * without it, for example after a lost resume, does not show the old text as pending again.
 */
export function useChatFirstSend(id: string): {
  text: string | null;
  forget: () => void;
} {
  const queryClient = useQueryClient();
  return {
    text: queryClient.getQueryData<string>(chatsKeys.firstSend(id)) ?? null,
    forget: () =>
      queryClient.removeQueries({
        queryKey: chatsKeys.firstSend(id),
        exact: true,
      }),
  };
}

/** Make a chat and send its first message; a refusal resolves as typed data. */
export function useCreateChatMutation() {
  const queryClient = useQueryClient();
  return useMutation(createChatMutationOptions(queryClient));
}
