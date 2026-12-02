import { useState } from "react";
import { toast } from "sonner";
import { DEFAULT_BOARD_KEY } from "../../../../shared/board-key.js";
import type { Board } from "../../../../shared/types.js";
import { FolderBrowserDialog } from "@/components/FolderBrowserDialog";
import { LoadingButton } from "@/components/LoadingButton";
import { Card, CardContent, CardFooter } from "@/components/ui/card";
import { FieldSet } from "@/components/ui/field";
import { BoardCreateRepositorySection } from "@/modules/boards/components/BoardCreateRepositorySection";
import { BoardFolderSection } from "@/modules/boards/components/BoardFolderSection";
import { BoardNameSection } from "@/modules/boards/components/BoardNameSection";
import { BoardRepositoriesSection } from "@/modules/boards/components/BoardRepositoriesSection";
import { BoardSettingsHeader } from "@/modules/boards/components/BoardSettingsHeader";
import { BoardTeamKeysSection } from "@/modules/boards/components/BoardTeamKeysSection";
import {
  addRepository,
  changeRepository,
  removeRepository,
} from "@/modules/boards/domain/board-form";
import {
  applySaved,
  checkBoardSettings,
  isDirty,
  placeRefusal,
  settingsValuesFromBoard,
  toPatch,
  withNewRepositories,
  type BoardSettingsErrors,
  type BoardSettingsValues,
  type SettingsSection,
} from "@/modules/boards/domain/board-settings";
import { useUpdateBoardMutation } from "@/modules/boards/queries/boards-queries";
import {
  initRepositoryErrorText,
  useInitRepositoryMutation,
} from "@/queries/board-repository-queries";
import { useRepositoryBrowser } from "./use-repository-browser";

interface BoardSettingsFormContainerProps {
  board: Board;
}

export function BoardSettingsFormContainer({
  board,
}: BoardSettingsFormContainerProps) {
  const update = useUpdateBoardMutation();
  const init = useInitRepositoryMutation();
  const [values, setValues] = useState<BoardSettingsValues>(() =>
    settingsValuesFromBoard(board),
  );
  const [errors, setErrors] = useState<BoardSettingsErrors>({});
  const [saving, setSaving] = useState(false);
  const isDefault = board.key === DEFAULT_BOARD_KEY;
  const createError = initRepositoryErrorText(init.data, init.error);

  const edit = (apply: (prev: BoardSettingsValues) => BoardSettingsValues) => {
    setErrors({});
    setValues(apply);
  };
  const repositoryBrowser = useRepositoryBrowser((index, path) =>
    edit((prev) => changeRepository(prev, index, { path })),
  );
  const sections: SettingsSection[] = isDefault
    ? ["name", "repositories"]
    : ["name", "repositories", "linearTeamKeys"];
  const dirtySections = sections.filter((section) =>
    isDirty(values, board, section),
  );
  const canSave =
    !board.archived &&
    !update.isPending &&
    !init.isPending &&
    dirtySections.length > 0;

  const saveSection = async (section: SettingsSection) => {
    if (section === "name") {
      const found = checkBoardSettings(values);
      if (found.name !== undefined) {
        setErrors(found);
        return false;
      }
    }
    setErrors({});
    const result = await update.mutateAsync({
      key: board.key,
      input: toPatch(values, board, section),
    });
    if (!result.ok) {
      setErrors(placeRefusal(result, values, section));
      return false;
    }
    setValues((prev) => applySaved(prev, result.board, section));
    return true;
  };

  /**
   * Save each changed section with its own board update, in field order, and stop at the first refusal.
   *
   * @remarks Each field keeps its own request and its own error, so one Save sends the same calls the three Saves sent.
   */
  const save = async () => {
    setSaving(true);
    try {
      for (const section of dirtySections) {
        if (!(await saveSection(section))) return;
      }
      toast.success("Board settings saved.");
    } finally {
      setSaving(false);
    }
  };

  const createRepository = async () => {
    const result = await init.mutateAsync(board.key);
    if (!result.ok) return;
    setValues((prev) => withNewRepositories(prev, board, result.board));
    toast.success("Repository created.");
  };

  return (
    <>
      <BoardSettingsHeader
        name={board.name}
        boardKey={board.key}
        archived={board.archived}
      />
      <FieldSet disabled={board.archived} className="min-w-0 gap-4">
        <Card>
          <form
            noValidate
            className="contents"
            onSubmit={(event) => {
              event.preventDefault();
              if (canSave && !saving) void save();
            }}
          >
            <CardContent className="flex flex-col gap-4">
              <BoardNameSection
                name={values.name}
                error={errors.name}
                onChange={(name) => edit((prev) => ({ ...prev, name }))}
              />
              <BoardRepositoriesSection
                repositories={values.repositories}
                pathOnly={isDefault}
                errors={errors}
                onChange={(index, patch) =>
                  edit((prev) => changeRepository(prev, index, patch))
                }
                onAdd={() => edit(addRepository)}
                onRemove={(index) =>
                  edit((prev) => removeRepository(prev, index))
                }
                onBrowse={repositoryBrowser.open}
              />
              {!isDefault && (
                <BoardTeamKeysSection
                  value={values.linearTeamKeys}
                  error={errors.linearTeamKeys}
                  onChange={(linearTeamKeys) =>
                    edit((prev) => ({ ...prev, linearTeamKeys }))
                  }
                />
              )}
            </CardContent>
            {!board.archived && (
              <CardFooter>
                <LoadingButton
                  variant="secondary"
                  type="submit"
                  loading={saving}
                  disabled={!canSave}
                >
                  Save
                </LoadingButton>
              </CardFooter>
            )}
          </form>
        </Card>
        {!board.archived && (
          <BoardCreateRepositorySection
            running={init.isPending}
            disabled={update.isPending}
            error={createError}
            onCreate={() => void createRepository()}
          />
        )}
        <BoardFolderSection folder={board.workspaceRoot} />
      </FieldSet>
      <FolderBrowserDialog
        {...repositoryBrowser.browser}
        onSelect={repositoryBrowser.select}
      />
    </>
  );
}
