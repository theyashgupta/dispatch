import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type { MakeTicketRequest } from "../../../../shared/chats.js";
import { chatListKeys } from "@/queries/chat-list-queries";
import { getTicketDraft, makeTicket } from "./chat-ticket-api.js";

export const chatTicketKeys = {
  draft: (id: string) => ["chat-ticket-draft", id] as const,
};

/**
 * Build the query options that read the ticket draft of a chat, or read nothing for no chat.
 *
 * @remarks The draft holds the last answer of the chat, which changes, so each open reads it again.
 */
export function ticketDraftQueryOptions(id: string | null) {
  return queryOptions({
    queryKey: chatTicketKeys.draft(id ?? ""),
    queryFn: () => getTicketDraft(id ?? ""),
    enabled: id !== null,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
}

/** Read the ticket draft of a chat. */
export function useTicketDraftQuery(id: string | null) {
  return useQuery(ticketDraftQueryOptions(id));
}

/**
 * Build the mutation options that make a card from a chat.
 *
 * @remarks The chat reads go stale on success, because the chat list and the chat links show the new card.
 */
export function makeTicketMutationOptions(queryClient: QueryClient) {
  return {
    mutationFn: ({ id, request }: { id: string; request: MakeTicketRequest }) =>
      makeTicket(id, request),
    onSuccess: async (
      result: Awaited<ReturnType<typeof makeTicket>>,
      { id }: { id: string },
    ) => {
      if (!result.ok) return;
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: chatListKeys.list }),
        queryClient.invalidateQueries({ queryKey: ["chats", "detail", id] }),
      ]);
    },
  };
}

/** Make a card from a chat. */
export function useMakeTicketMutation() {
  return useMutation(makeTicketMutationOptions(useQueryClient()));
}
