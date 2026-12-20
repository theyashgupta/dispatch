import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type { Board, BoardKey, BoardList } from "../../../../shared/types.js";
import type { UpdateBoardInput } from "../../../../shared/board-create.js";
import type { PolicyPayload } from "@/modules/boards/domain/policy-form";
import { boardListKeys } from "@/queries/board-list-queries";
import { boardSnapshotKeys } from "@/queries/board-snapshot-queries";
import { orchestrationKey } from "@/queries/orchestration-summary-queries";
import { workspaceFoldersKeys } from "@/queries/workspace-folders-queries";
import {
  archiveBoard,
  deleteBoard,
  getBoardDeletePreview,
  getBoardDetail,
  getChatMoves,
  postChatMoves,
  restoreBoard,
  saveBoardPolicy,
  updateBoard,
  type BoardWriteResult,
  type ChatMovesResult,
  type PolicySaveResult,
} from "./boards-api.js";

export const boardsKeys = {
  detail: (key: BoardKey) => [...boardListKeys.all, "detail", key] as const,
  chatMoves: (key: BoardKey) =>
    [...boardListKeys.all, "chat-moves", key] as const,
};

/**
 * Read one board fresh each time the settings page opens.
 *
 * @remarks The default board's folders come from Settings, so a cached copy could show a list
 * that Settings already changed.
 */
export function boardDetailQueryOptions(key: BoardKey) {
  return queryOptions({
    queryKey: boardsKeys.detail(key),
    queryFn: () => getBoardDetail(key),
    staleTime: 0,
    gcTime: 0,
  });
}

export function useBoardDetailQuery(key: BoardKey) {
  return useQuery(boardDetailQueryOptions(key));
}

/**
 * Refresh the board list and counts before the mutation resolves.
 *
 * @remarks A navigation right after a write must see the fresh list, or the root route would
 * reject a board that was just created or keep one that was just archived.
 */
function refreshBoards(queryClient: QueryClient) {
  return async (result: BoardWriteResult) => {
    if (result.ok) {
      await queryClient.invalidateQueries({ queryKey: boardListKeys.all });
    }
  };
}

/**
 * Build the mutation options that change a board.
 *
 * @remarks A saved repository list changes the folders the Start dialog reads for that board. The
 * folder list is reset, not invalidated, so a closed dialog never opens on the old list.
 */
export function updateBoardMutationOptions(queryClient: QueryClient) {
  const refresh = refreshBoards(queryClient);
  return {
    mutationFn: (vars: { key: BoardKey; input: UpdateBoardInput }) =>
      updateBoard(vars.key, vars.input),
    onSuccess: async (
      result: BoardWriteResult,
      vars: { key: BoardKey; input: UpdateBoardInput },
    ) => {
      await Promise.all([
        refresh(result),
        result.ok
          ? queryClient.resetQueries({
              queryKey: workspaceFoldersKeys.folders(vars.key),
            })
          : undefined,
      ]);
    },
  };
}

export function archiveBoardMutationOptions(queryClient: QueryClient) {
  return { mutationFn: archiveBoard, onSuccess: refreshBoards(queryClient) };
}

export function restoreBoardMutationOptions(queryClient: QueryClient) {
  return { mutationFn: restoreBoard, onSuccess: refreshBoards(queryClient) };
}

export function useUpdateBoardMutation() {
  return useMutation(updateBoardMutationOptions(useQueryClient()));
}

export function useArchiveBoardMutation() {
  return useMutation(archiveBoardMutationOptions(useQueryClient()));
}

export function useRestoreBoardMutation() {
  return useMutation(restoreBoardMutationOptions(useQueryClient()));
}

/**
 * Read what deleting a board removes, fresh each time the dialog opens.
 *
 * @remarks The key sits outside the board list keys, so the list refresh after a delete never asks
 * for the preview of a board that is gone.
 */
export function boardDeletePreviewQueryOptions(key: BoardKey) {
  return queryOptions({
    queryKey: ["board-delete-preview", key] as const,
    queryFn: () => getBoardDeletePreview(key),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
}

/** Read what deleting the board removes. */
export function useBoardDeletePreviewQuery(key: BoardKey) {
  return useQuery(boardDeletePreviewQueryOptions(key));
}

/** Build the mutation options that delete an archived board, then refresh the board list. */
export function deleteBoardMutationOptions(queryClient: QueryClient) {
  return {
    mutationFn: (vars: { key: BoardKey; deleteWorkspaceFolders: boolean }) =>
      deleteBoard(vars.key, vars.deleteWorkspaceFolders),
    onSuccess: async (result: Awaited<ReturnType<typeof deleteBoard>>) => {
      if (result.ok) {
        await queryClient.invalidateQueries({ queryKey: boardListKeys.all });
      }
    },
  };
}

/** Delete an archived board. */
export function useDeleteBoardMutation() {
  return useMutation(deleteBoardMutationOptions(useQueryClient()));
}

/**
 * Build the mutation options of Save policy.
 *
 * @remarks
 * The saved policy goes into the cached board detail and board list at once, so the form never shows the old values before the next refetch. The orchestration summary refreshes too, because its group budgets come from the policy.
 */
export function savePolicyMutationOptions(
  queryClient: QueryClient,
  key: BoardKey,
) {
  const withPolicy = (board: Board, saved: Board): Board =>
    board.key === key ? { ...board, policy: saved.policy } : board;
  return {
    mutationFn: (policy: PolicyPayload) => saveBoardPolicy(key, policy),
    onSuccess: (outcome: PolicySaveResult) => {
      if (!outcome.ok) return;
      queryClient.setQueryData<Board | null>(boardsKeys.detail(key), (board) =>
        board ? withPolicy(board, outcome.board) : board,
      );
      queryClient.setQueryData<BoardList>(boardListKeys.list, (list) =>
        list === undefined
          ? list
          : {
              ...list,
              boards: list.boards.map((b) => withPolicy(b, outcome.board)),
            },
      );
      void queryClient.invalidateQueries({ queryKey: orchestrationKey(key) });
    },
  };
}

/** Save the loop policy of the board. */
export function useSavePolicyMutation(key: BoardKey) {
  return useMutation(savePolicyMutationOptions(useQueryClient(), key));
}

/**
 * Build the query options for the idle terminal sessions of a board that can move to chat.
 *
 * @remarks Read fresh after each save, because the list changes as sessions start and finish.
 */
export function chatMovesQueryOptions(key: BoardKey) {
  return queryOptions({
    queryKey: boardsKeys.chatMoves(key),
    queryFn: () => getChatMoves(key),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
}

/** Return a function that reads the movable sessions of a board fresh. */
export function useFetchChatMoves() {
  const queryClient = useQueryClient();
  return (key: BoardKey) => queryClient.fetchQuery(chatMovesQueryOptions(key));
}

/** Build the mutation options that move sessions of a board to chat, then refresh its cards. */
export function chatMovesMutationOptions(
  queryClient: QueryClient,
  key: BoardKey,
) {
  return {
    mutationFn: (cardIds: string[]) => postChatMoves(key, cardIds),
    onSuccess: async (result: ChatMovesResult) => {
      if (result.ok) {
        await queryClient.invalidateQueries({
          queryKey: boardSnapshotKeys.board(key),
        });
      }
    },
  };
}

/** Move the listed sessions of the board to chat. */
export function useChatMovesMutation(key: BoardKey) {
  return useMutation(chatMovesMutationOptions(useQueryClient(), key));
}
