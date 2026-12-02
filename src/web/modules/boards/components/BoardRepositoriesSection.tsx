import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import type { RepositoryValues } from "@/modules/boards/domain/board-form";
import type { BoardSettingsErrors } from "@/modules/boards/domain/board-settings";
import { BoardRepositoryList } from "./BoardRepositoryList";

interface BoardRepositoriesSectionProps {
  repositories: RepositoryValues[];
  pathOnly: boolean;
  errors: BoardSettingsErrors;
  onChange: (index: number, patch: Partial<RepositoryValues>) => void;
  onAdd: () => void;
  onRemove: (index: number) => void;
  onBrowse: (index: number) => void;
}

export function BoardRepositoriesSection({
  repositories,
  pathOnly,
  errors,
  onChange,
  onAdd,
  onRemove,
  onBrowse,
}: BoardRepositoriesSectionProps) {
  return (
    <Field role="group" aria-labelledby="board-settings-repositories-label">
      <FieldLabel id="board-settings-repositories-label">
        Repositories
      </FieldLabel>
      <FieldDescription>
        Dispatch cuts a worktree from these repositories at each session start.
      </FieldDescription>
      {repositories.length === 0 && (
        <p className="m-0 text-sm text-muted-foreground">
          This board has no repository.
        </p>
      )}
      <BoardRepositoryList
        repositories={repositories}
        pathOnly={pathOnly}
        rowErrors={errors.repositoryRows}
        error={errors.repositories}
        onChange={onChange}
        onAdd={onAdd}
        onRemove={onRemove}
        onBrowse={onBrowse}
      />
    </Field>
  );
}
