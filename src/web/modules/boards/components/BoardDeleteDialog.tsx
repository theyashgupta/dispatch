import type { BoardDeletePreview } from "../../../../shared/types.js";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface BoardDeleteDialogProps {
  name: string;
  preview: BoardDeletePreview | null;
  typed: string;
  canDelete: boolean;
  deleteFolders: boolean;
  error: string | null;
  errorFolders: string[];
  pending: boolean;
  onTypedChange: (value: string) => void;
  onDeleteFoldersChange: (value: boolean) => void;
  onClose: () => void;
  onDelete: () => void;
}

export function BoardDeleteDialog({
  name,
  preview,
  typed,
  canDelete,
  deleteFolders,
  error,
  errorFolders,
  pending,
  onTypedChange,
  onDeleteFoldersChange,
  onClose,
  onDelete,
}: BoardDeleteDialogProps) {
  const title = `Delete board ${name}?`;
  const cards =
    preview === null
      ? null
      : `${preview.cardCount} ${preview.cardCount === 1 ? "card" : "cards"}`;
  return (
    <ConfirmDialog
      label={title}
      contentClassName="max-h-9/10 overflow-y-auto"
      title={title}
      description={
        cards === null
          ? error === null
            ? "Loading what this deletes."
            : "The board cannot be deleted now."
          : `This board has ${cards}. The cards, their comments and their history are deleted. This cannot be undone.`
      }
      error={
        error !== null && errorFolders.length > 0 ? (
          <>
            {error}
            <ul className="m-0 mt-(--space-xs) max-h-32 list-none overflow-y-auto p-0 font-mono text-xs font-normal break-all">
              {errorFolders.map((folder) => (
                <li key={folder}>{folder}</li>
              ))}
            </ul>
          </>
        ) : (
          error
        )
      }
      cancelLabel="Cancel"
      confirmLabel="Delete board"
      confirmVariant="danger"
      confirmDisabled={!canDelete}
      pending={pending}
      onClose={onClose}
      onConfirm={onDelete}
    >
      {preview !== null && (
        <div className="flex min-w-0 flex-col gap-(--space-md)">
          {preview.workspaceFolders.length > 0 && (
            <div className="flex flex-col gap-(--space-xs)">
              <p className="m-0 text-sm text-muted-foreground">
                {deleteFolders
                  ? "These workspace folders are deleted too:"
                  : "These workspace folders stay on disk:"}
              </p>
              <ul className="m-0 max-h-32 list-none overflow-y-auto rounded-md border border-border bg-card p-(--space-sm) font-mono text-xs break-all">
                {preview.workspaceFolders.map((folder) => (
                  <li key={folder}>{folder}</li>
                ))}
              </ul>
              <Label className="cursor-pointer items-start gap-2 font-normal">
                <Checkbox
                  checked={deleteFolders}
                  onCheckedChange={(checked) =>
                    onDeleteFoldersChange(checked === true)
                  }
                  className="mt-0.5 cursor-pointer"
                />
                Also delete the workspace folders of these cards
              </Label>
            </div>
          )}
          {preview.linearTeamKeys.length > 0 && (
            <p className="m-0 text-sm text-muted-foreground">
              {`Linear tickets of ${preview.linearTeamKeys.join(", ")} can come back on the default board at the next sync.`}
            </p>
          )}
          <Field className="gap-(--space-xs)">
            <Label htmlFor="board-delete-confirm" className="wrap-anywhere">
              {`Type ${name} to confirm`}
            </Label>
            <Input
              id="board-delete-confirm"
              autoComplete="off"
              spellCheck={false}
              value={typed}
              onChange={(event) => onTypedChange(event.target.value)}
            />
          </Field>
        </div>
      )}
    </ConfirmDialog>
  );
}
