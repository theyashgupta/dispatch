import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type { BoardKey, Column } from "../../../../shared/types.js";
import { fetchEvents } from "@/queries/activity-api";
import { boardListKeys } from "@/queries/board-list-queries";
import { boardSnapshotKeys } from "@/queries/board-snapshot-queries";
import {
  cleanupCard,
  moveCard,
  openEditor,
  switchSession,
} from "@/queries/cards-api";
import {
  restartSession,
  assignCardToMe,
  ensureTerminal,
  getCardComments,
  moveCardToBoard,
  postCardComment,
  runClaude,
  setCardBlockedBy,
  setCardLinearState,
} from "./detail-api.js";

export const detailKeys = {
  all: ["detail"] as const,
  comments: (
    id: string,
    commentCount: number | undefined,
    lastCommentId: string | undefined,
  ) => ["detail", "card", id, "comments", commentCount, lastCommentId] as const,
  events: (board: BoardKey, id: string) =>
    ["detail", "card", id, "events", board] as const,
};

/**
 * Build the query options for a card's stored Linear comments.
 *
 * @remarks The key carries the comment count and the last comment id because the list is capped at five, so a new comment on a full card leaves the count unchanged. While a new key loads, the previous list shows only when it belongs to the same card.
 */
export function cardCommentsQueryOptions(
  id: string,
  commentCount: number | undefined,
  lastCommentId: string | undefined,
) {
  return queryOptions({
    queryKey: detailKeys.comments(id, commentCount, lastCommentId),
    queryFn: () => getCardComments(id),
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[2] === id ? previous : [],
    staleTime: 0,
  });
}

export function cardEventsQueryOptions(board: BoardKey, id: string) {
  return queryOptions({
    queryKey: detailKeys.events(board, id),
    queryFn: () => fetchEvents(board, id),
    staleTime: 0,
  });
}

export function useCardCommentsQuery(
  id: string,
  commentCount: number | undefined,
  lastCommentId: string | undefined,
) {
  return useQuery(cardCommentsQueryOptions(id, commentCount, lastCommentId));
}

export function useCardEventsQuery(board: BoardKey, id: string) {
  return useQuery(cardEventsQueryOptions(board, id));
}

export function useEnsureTerminalMutation() {
  return useMutation({ mutationFn: (id: string) => ensureTerminal(id) });
}

export function useRunClaudeMutation() {
  return useMutation({ mutationFn: (id: string) => runClaude(id) });
}

export function useSwitchSessionMutation() {
  return useMutation({
    mutationFn: ({
      cardId,
      sessionId,
    }: {
      cardId: string;
      sessionId: string;
    }) => switchSession(cardId, sessionId),
  });
}

export function useOpenEditorMutation() {
  return useMutation({
    mutationFn: ({ id, editor }: { id: string; editor: "code" | "cursor" }) =>
      openEditor(id, editor),
  });
}

/**
 * Move a card to a column from the panel header.
 *
 * @remarks A plain request with no optimistic cache write. The board stream carries the result.
 */
export function usePanelMoveCardMutation() {
  return useMutation({
    mutationFn: ({ id, column }: { id: string; column: Column }) =>
      moveCard(id, column),
  });
}

export function moveCardToBoardMutationOptions(queryClient: QueryClient) {
  return {
    mutationFn: (vars: { id: string; from: BoardKey; board: BoardKey }) =>
      moveCardToBoard(vars.id, vars.board),
    onSuccess: async (
      result: Awaited<ReturnType<typeof moveCardToBoard>>,
      vars: { id: string; from: BoardKey; board: BoardKey },
    ) => {
      if (!result.ok) return;
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: boardSnapshotKeys.board(vars.from),
        }),
        queryClient.invalidateQueries({
          queryKey: boardSnapshotKeys.board(vars.board),
        }),
        queryClient.invalidateQueries({ queryKey: boardListKeys.counts }),
      ]);
    },
  };
}

export function useMoveCardToBoardMutation() {
  return useMutation(moveCardToBoardMutationOptions(useQueryClient()));
}

export function useCleanupCardMutation() {
  return useMutation({ mutationFn: (id: string) => cleanupCard(id) });
}

export function usePostCardCommentMutation() {
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: string }) =>
      postCardComment(id, body),
  });
}

export function useAssignCardToMeMutation() {
  return useMutation({ mutationFn: (id: string) => assignCardToMe(id) });
}

export function useSetCardLinearStateMutation() {
  return useMutation({
    mutationFn: ({ id, stateId }: { id: string; stateId: string }) =>
      setCardLinearState(id, stateId),
  });
}

export function useSetCardBlockedByMutation() {
  return useMutation({
    mutationFn: ({ id, blockedBy }: { id: string; blockedBy: string[] }) =>
      setCardBlockedBy(id, blockedBy),
  });
}

export function restartSessionOptions(client: QueryClient) {
  return {
    mutationFn: restartSession,
    onSuccess: (result: Awaited<ReturnType<typeof restartSession>>) => {
      if (result.ok)
        return client.invalidateQueries({ queryKey: boardSnapshotKeys.all });
    },
  };
}

export function useRestartSession() {
  return useMutation(restartSessionOptions(useQueryClient()));
}
