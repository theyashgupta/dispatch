import { useState } from "react";
import { useSearch } from "@tanstack/react-router";
import { toast } from "sonner";
import { DEFAULT_BOARD_KEY } from "../../../../shared/board-key.js";
import type { Board, BoardKey } from "../../../../shared/types.js";
import { ArchiveBoardDialog } from "@/modules/boards/components/ArchiveBoardDialog";
import { ArchivedBoards } from "@/modules/boards/components/ArchivedBoards";
import { BoardsEmpty } from "@/modules/boards/components/BoardsEmpty";
import { BoardsError } from "@/modules/boards/components/BoardsError";
import { BoardsList } from "@/modules/boards/components/BoardsList";
import { BoardsLoading } from "@/modules/boards/components/BoardsLoading";
import { BoardsTable } from "@/modules/boards/components/BoardsTable";
import { boardRows } from "@/modules/boards/domain/board-rows";
import { failureText } from "@/modules/boards/domain/board-form";
import { useBoardsNavigation } from "./use-boards-navigation";
import {
  useArchiveBoardMutation,
  useRestoreBoardMutation,
} from "@/modules/boards/queries/boards-queries";
import {
  useBoardCountsQuery,
  useBoardListQuery,
} from "@/queries/board-list-queries";
import { BoardDeleteContainer } from "./BoardDeleteContainer";
import { BoardFormContainer } from "./BoardFormContainer";

export function BoardsContainer() {
  const nav = useBoardsNavigation();
  const search = useSearch({ from: "/boards/" });
  const list = useBoardListQuery();
  const counts = useBoardCountsQuery();
  const archive = useArchiveBoardMutation();
  const restore = useRestoreBoardMutation();
  const [archiveTarget, setArchiveTarget] = useState<Board | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Board | null>(null);
  const [restoringKeys, setRestoringKeys] = useState<ReadonlySet<BoardKey>>(
    new Set(),
  );

  const runArchive = async (board: Board) => {
    const result = await archive.mutateAsync(board.key);
    setArchiveTarget(null);
    if (!result.ok) {
      toast.error(failureText("Archive board failed", result.error), {
        action: { label: "Retry", onClick: () => void runArchive(board) },
      });
      return;
    }
    toast.success(`Board ${board.name} archived.`);
    if (search.board === board.key) nav.leaveBoard();
  };

  const runRestore = async (board: Board) => {
    setRestoringKeys((prev) => new Set(prev).add(board.key));
    const result = await restore.mutateAsync(board.key);
    setRestoringKeys((prev) => {
      const next = new Set(prev);
      next.delete(board.key);
      return next;
    });
    if (!result.ok) {
      toast.error(failureText("Restore failed", result.error), {
        action: { label: "Retry", onClick: () => void runRestore(board) },
      });
      return;
    }
    toast.success(`Board ${board.name} restored.`);
  };

  if (list.isPending) return <BoardsLoading />;
  if (list.data === undefined) {
    return (
      <BoardsError
        title="Boards did not load"
        message={list.error?.message ?? "The request failed"}
        onRetry={() => void list.refetch()}
      />
    );
  }

  const { boards, knownLinearTeamKeys } = list.data;
  const rows = boardRows(boards, counts.data?.counts, knownLinearTeamKeys);
  const onlyDefault =
    rows.length === 1 && rows[0]?.board.key === DEFAULT_BOARD_KEY;

  return (
    <>
      <BoardsTable
        rows={rows}
        onOpen={(board) => nav.openBoard(board.key)}
        onEdit={(board) => nav.openSettings(board.key)}
        onArchive={setArchiveTarget}
      />
      <BoardsList
        rows={rows}
        onOpen={(board) => nav.openBoard(board.key)}
        onEdit={(board) => nav.openSettings(board.key)}
        onArchive={setArchiveTarget}
      />
      {onlyDefault && <BoardsEmpty onNewBoard={nav.openCreateDialog} />}
      <ArchivedBoards
        boards={boards.filter((board) => board.archived)}
        restoringKeys={restoringKeys}
        onRestore={(board) => void runRestore(board)}
        onDelete={setDeleteTarget}
      />
      {deleteTarget !== null && (
        <BoardDeleteContainer
          key={deleteTarget.key}
          board={deleteTarget}
          onClose={() => setDeleteTarget(null)}
          onDeleted={(key) => {
            setDeleteTarget(null);
            if (search.board === key) nav.leaveBoard();
          }}
        />
      )}
      {search.dialog === "new" && (
        <BoardFormContainer
          boards={boards}
          knownLinearTeamKeys={knownLinearTeamKeys}
          onClose={nav.closeCreateDialog}
        />
      )}
      {archiveTarget !== null && (
        <ArchiveBoardDialog
          name={archiveTarget.name}
          pending={archive.isPending}
          onClose={() => setArchiveTarget(null)}
          onArchive={() => void runArchive(archiveTarget)}
        />
      )}
    </>
  );
}
