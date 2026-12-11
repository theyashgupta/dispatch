import { useState } from "react";
import { toast } from "sonner";
import type { Board, BoardKey } from "../../../../shared/types.js";
import { BoardDeleteDialog } from "@/modules/boards/components/BoardDeleteDialog";
import {
  deleteConfirmed,
  deletedBoardText,
} from "@/modules/boards/domain/board-archive";
import {
  useBoardDeletePreviewQuery,
  useDeleteBoardMutation,
} from "@/modules/boards/queries/boards-queries";

interface BoardDeleteContainerProps {
  board: Board;
  onClose: () => void;
  onDeleted: (key: BoardKey) => void;
}

export function BoardDeleteContainer({
  board,
  onClose,
  onDeleted,
}: BoardDeleteContainerProps) {
  const preview = useBoardDeletePreviewQuery(board.key);
  const remove = useDeleteBoardMutation();
  const [typed, setTyped] = useState("");
  const [deleteFolders, setDeleteFolders] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorFolders, setErrorFolders] = useState<string[]>([]);
  const folders = preview.data?.workspaceFolders.length ?? 0;

  const runDelete = async () => {
    setError(null);
    setErrorFolders([]);
    const outcome = await remove.mutateAsync({
      key: board.key,
      deleteWorkspaceFolders: deleteFolders && folders > 0,
    });
    if (!outcome.ok) {
      setError(outcome.error);
      setErrorFolders(outcome.folders ?? []);
      return;
    }
    toast.success(deletedBoardText(board.name, outcome.data.result));
    onDeleted(board.key);
  };

  return (
    <BoardDeleteDialog
      name={board.name}
      preview={preview.data ?? null}
      typed={typed}
      canDelete={
        preview.data !== undefined && deleteConfirmed(typed, board.name)
      }
      deleteFolders={deleteFolders}
      error={
        error ??
        (preview.isError
          ? `Could not load what this deletes: ${preview.error.message}`
          : null)
      }
      errorFolders={errorFolders}
      pending={remove.isPending}
      onTypedChange={setTyped}
      onDeleteFoldersChange={setDeleteFolders}
      onClose={onClose}
      onDelete={() => void runDelete()}
    />
  );
}
