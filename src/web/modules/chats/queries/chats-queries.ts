import type { LimitRecoveryUpdate } from "../../../../shared/limit-recovery.js";
import {
  attachmentDraft,
  type SessionAttachment,
} from "../../../../shared/session-attachments.js";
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
  setChatRecovery,
  deleteChat,
  getChat,
  getProviderModels,
  getChatScratch,
  getChatRepository,
  getChatWorktree,
  type DeleteChatInput,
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
  repository: (folder: string) => ["chats", "repository", folder] as const,
  worktree: (id: string) => ["chats", "worktree", id] as const,
  scratch: (id: string) => ["chats", "scratch", id] as const,
  fromCard: (id: string) => ["chats", "from-card", id] as const,
};

function polls(state: SupervisorState | undefined): boolean {
  return state !== undefined && chatMark(state) !== null;
}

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

export function useUpdateChatMutation() {
  const queryClient = useQueryClient();
  return useMutation(updateChatMutationOptions(queryClient));
}

/** Build the mutation options that delete a chat. See docs/adr/chat-deletion.md. */
export function deleteChatMutationOptions(
  queryClient: QueryClient,
  leave?: (id: string) => Promise<void> | void,
) {
  return {
    mutationFn: deleteChat,
    onSuccess: async (result: DeleteChatResult, input: DeleteChatInput) => {
      const id = typeof input === "string" ? input : input.id;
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

export function useDeleteChatMutation(
  leave?: (id: string) => Promise<void> | void,
) {
  const queryClient = useQueryClient();
  return useMutation(deleteChatMutationOptions(queryClient, leave));
}

/**
 * Build the query options that read one chat.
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
      query.state.data?.state === "usage_limit_wait" ||
      query.state.data?.pendingClaudeAccountId !== undefined
        ? CHATS_POLL_MS
        : false,
  });
}

export function useChatQuery(id: string) {
  return useQuery(chatQueryOptions(id));
}

/** Build the query options that count the files of the scratch folder of the chat in the delete dialog. See docs/adr/chat-deletion.md. */
export function chatScratchQueryOptions(id: string | null) {
  return queryOptions({
    queryKey: chatsKeys.scratch(id ?? ""),
    queryFn: () => getChatScratch(id ?? ""),
    enabled: id !== null,
    staleTime: 0,
    gcTime: 0,
  });
}

export function useChatScratchQuery(id: string | null) {
  return useQuery(chatScratchQueryOptions(id));
}

export function fromCardQueryOptions(id: string | null) {
  return queryOptions({
    queryKey: chatsKeys.fromCard(id ?? ""),
    queryFn: () => getCard(id ?? ""),
    enabled: id !== null,
    retry: false,
    refetchOnWindowFocus: false,
  });
}

export function useFromCardQuery(id: string | null) {
  return useQuery(fromCardQueryOptions(id));
}

export function useRefreshChat() {
  const queryClient = useQueryClient();
  return (id: string) =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: chatsKeys.detail(id) }),
      queryClient.invalidateQueries({ queryKey: chatsKeys.list }),
    ]);
}

/** Build the mutation options that make a chat and send its first message. See docs/adr/chat-first-send.md. */
export function createChatMutationOptions(queryClient: QueryClient) {
  return {
    mutationFn: (request: CreateChatRequest) => createChat(request),
    onSuccess: async (result: CreateChatResult, request: CreateChatRequest) => {
      if (!result.ok) return;
      queryClient.setQueryData(chatsKeys.detail(result.chat.id), result.chat);
      const id = result.chat.id;
      queryClient.setQueryData(chatsKeys.firstSend(id), {
        text: request.text,
        ...attachmentDraft(request.attachments ?? []),
      });
      await queryClient.invalidateQueries({ queryKey: chatsKeys.list });
    },
  };
}

/** The first message of a chat that this page made. See docs/adr/chat-first-send.md. */
export function useChatFirstSend(id: string): {
  text: string | null;
  attachments?: SessionAttachment[];
  previews?: Record<string, string>;
  forget: () => void;
} {
  const queryClient = useQueryClient();
  const first = queryClient.getQueryData<{
    text: string;
    attachments: SessionAttachment[];
    previews: Record<string, string>;
  }>(chatsKeys.firstSend(id));
  return {
    text: first?.text ?? null,
    attachments: first?.attachments,
    previews: first?.previews,
    forget: () =>
      queryClient.removeQueries({
        queryKey: chatsKeys.firstSend(id),
        exact: true,
      }),
  };
}

export function useCreateChatMutation() {
  const queryClient = useQueryClient();
  return useMutation(createChatMutationOptions(queryClient));
}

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

export function useMoveChatAccountMutation() {
  const queryClient = useQueryClient();
  return useMutation(moveChatAccountMutationOptions(queryClient));
}

export function chatRepositoryQueryOptions(folder: string | null) {
  return queryOptions({
    queryKey: chatsKeys.repository(folder ?? ""),
    queryFn: () => getChatRepository(folder ?? ""),
    enabled: folder !== null,
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
}

export function useChatRepositoryQuery(folder: string | null) {
  return useQuery(chatRepositoryQueryOptions(folder));
}

export function chatWorktreeQueryOptions(id: string | null) {
  return queryOptions({
    queryKey: chatsKeys.worktree(id ?? ""),
    queryFn: () => getChatWorktree(id ?? ""),
    enabled: id !== null,
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
}

export function useChatWorktreeQuery(id: string | null) {
  return useQuery(chatWorktreeQueryOptions(id));
}

export function providerModelsQueryOptions(load: boolean) {
  return queryOptions({
    queryKey: ["providers", "models"],
    queryFn: getProviderModels,
    enabled: load,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchInterval: false,
  });
}
export function useProviderModels(load: boolean) {
  const query = useQuery(providerModelsQueryOptions(load));
  return {
    catalog: query.isError ? undefined : query.data,
    listMessage: query.isFetching
      ? "Loading models…"
      : query.isError
        ? "Could not load models. Reopen to try again."
        : undefined,
    loading: query.isFetching,
    refresh: () =>
      query
        .refetch()
        .then((result) => (result.isError ? undefined : result.data)),
  };
}

export function chatRecoveryMutationOptions(client: QueryClient) {
  return {
    mutationFn: ({
      id,
      request,
    }: {
      id: string;
      request: LimitRecoveryUpdate;
    }) => setChatRecovery(id, request),
    onSettled: (_data: unknown, _error: unknown, { id }: { id: string }) =>
      Promise.all([
        client.invalidateQueries({ queryKey: chatsKeys.detail(id) }),
        client.invalidateQueries({ queryKey: chatsKeys.list }),
      ]),
  };
}

export function useChatRecoveryMutation() {
  return useMutation(chatRecoveryMutationOptions(useQueryClient()));
}
