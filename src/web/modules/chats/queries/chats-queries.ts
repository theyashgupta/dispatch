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
  UpdateChatRequest,
} from "../../../../shared/chats.js";
import type { SupervisorState } from "../../../../shared/types.js";
import { chatMark } from "@/modules/chats/domain/chat-state";
import { getCard } from "@/queries/cards-api";
import { chatListKeys } from "@/queries/chat-list-queries";
import { modelKeys } from "@/queries/stream-queries";
import {
  createChat,
  deleteChat,
  getChat,
  getChatScratch,
  moveChatAccount,
  updateChat,
  type CreateChatResult,
  type DeleteChatResult,
  type UpdateChatResult,
} from "./chats-api.js";

export const CHATS_POLL_MS = 2_000;

export const chatsKeys = {
  ...chatListKeys,
  detail: (id: string) => ["chats", "detail", id] as const,
  firstSend: (id: string) => ["chats", "first-send", id] as const,
  scratch: (id: string) => ["chats", "scratch", id] as const,
  fromCard: (id: string) => ["chats", "from-card", id] as const,
};

/** True when a chat state changes on its own, so its reads must poll. */
function polls(state: SupervisorState | undefined): boolean {
  return state !== undefined && chatMark(state) !== null;
}

/** Build the mutation options that rename, pin or unpin a chat; a refusal resolves as typed data. */
export function updateChatMutationOptions(queryClient: QueryClient) {
  return {
    mutationFn: ({ id, request }: { id: string; request: UpdateChatRequest }) =>
      updateChat(id, request),
    onSuccess: async (result: UpdateChatResult) => {
      if (!result.ok) return;
      queryClient.setQueryData(chatsKeys.detail(result.chat.id), result.chat);
      await queryClient.invalidateQueries({ queryKey: chatsKeys.list });
    },
  };
}

/** Rename, pin or unpin a chat. */
export function useUpdateChatMutation() {
  const queryClient = useQueryClient();
  return useMutation(updateChatMutationOptions(queryClient));
}

/**
 * Build the mutation options that delete a chat.
 *
 * @remarks `leave` runs first, so a page that shows the chat goes away before its detail cache does
 * and never reads the deleted chat again. Then the chat leaves the list cache at once, so no row
 * shows a deleted chat until the next read, also when `leave` fails.
 */
export function deleteChatMutationOptions(
  queryClient: QueryClient,
  leave?: (id: string) => Promise<void> | void,
) {
  return {
    mutationFn: (id: string) => deleteChat(id),
    onSuccess: async (result: DeleteChatResult, id: string) => {
      if (!result.ok) return;
      try {
        await leave?.(id);
      } finally {
        queryClient.setQueryData<ChatSummary[]>(chatsKeys.list, (list) =>
          list?.filter((c) => c.id !== id),
        );
        queryClient.removeQueries({ queryKey: chatsKeys.detail(id) });
        await queryClient.invalidateQueries({ queryKey: chatsKeys.list });
      }
    },
  };
}

/** Delete a chat; `leave` runs after the delete and before the cache drops the chat. */
export function useDeleteChatMutation(
  leave?: (id: string) => Promise<void> | void,
) {
  const queryClient = useQueryClient();
  return useMutation(deleteChatMutationOptions(queryClient, leave));
}

/**
 * Build the query options that read one chat, polled every 2 s while it works, waits for the user or
 * has a queued account change.
 *
 * @remarks A queued change runs after the turn ended, so the read at the turn end is too early.
 */
export function chatQueryOptions(id: string) {
  return queryOptions({
    queryKey: chatsKeys.detail(id),
    queryFn: () => getChat(id),
    staleTime: 2_000,
    refetchOnWindowFocus: true,
    refetchInterval: (query) =>
      polls(query.state.data?.state) ||
      query.state.data?.pendingClaudeAccountId !== undefined
        ? CHATS_POLL_MS
        : false,
  });
}

/** Read one chat. */
export function useChatQuery(id: string) {
  return useQuery(chatQueryOptions(id));
}

/**
 * Build the query options that count the files of the scratch folder of the chat in the delete dialog.
 *
 * @remarks A null id reads nothing, so the count is read only while the dialog is open. No count
 * is kept after the dialog closes, because Claude can write files before the next open.
 */
export function chatScratchQueryOptions(id: string | null) {
  return queryOptions({
    queryKey: chatsKeys.scratch(id ?? ""),
    queryFn: () => getChatScratch(id ?? ""),
    enabled: id !== null,
    staleTime: 0,
    gcTime: 0,
  });
}

/** Count the files of the scratch folder of the chat in the delete dialog. */
export function useChatScratchQuery(id: string | null) {
  return useQuery(chatScratchQueryOptions(id));
}

/**
 * Build the query options that read the card a new chat starts from, or read nothing for no card.
 *
 * @remarks An unknown card reads as null and a failed read does not retry, so the home stays empty.
 */
export function fromCardQueryOptions(id: string | null) {
  return queryOptions({
    queryKey: chatsKeys.fromCard(id ?? ""),
    queryFn: () => getCard(id ?? ""),
    enabled: id !== null,
    retry: false,
    refetchOnWindowFocus: false,
  });
}

/** Read the card a new chat starts from. */
export function useFromCardQuery(id: string | null) {
  return useQuery(fromCardQueryOptions(id));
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

/** Build the mutation options that move a chat onto an account, then read the chat and its model again. */
export function moveChatAccountMutationOptions(queryClient: QueryClient) {
  return {
    mutationFn: (vars: { id: string; accountId: string }) =>
      moveChatAccount(vars.id, vars.accountId),
    onSettled: (
      _result: unknown,
      _error: unknown,
      vars: { id: string; accountId: string },
    ) =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: chatsKeys.detail(vars.id) }),
        queryClient.invalidateQueries({
          queryKey: modelKeys.card({ chatId: vars.id }),
        }),
      ]),
  };
}

/** Move a chat onto an account; a refusal resolves as typed data. */
export function useMoveChatAccountMutation() {
  const queryClient = useQueryClient();
  return useMutation(moveChatAccountMutationOptions(queryClient));
}
