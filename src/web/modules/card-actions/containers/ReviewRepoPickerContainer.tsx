import { useEffect } from "react";
import type { BoardKey } from "../../../../shared/types.js";
import { WorkspacePickerSection } from "@/modules/card-actions/components/WorkspacePickerSection";
import type { RepoChoice } from "@/modules/card-actions/domain/start-request";
import { useWorkspacePicker } from "./use-workspace-picker";

interface ReviewRepoPickerContainerProps {
  board: BoardKey;
  clonePath: string;
  onChange: (repos: RepoChoice[]) => void;
}

const NO_INTERACTION = () => {};

export function ReviewRepoPickerContainer({
  board,
  clonePath,
  onChange,
}: ReviewRepoPickerContainerProps) {
  const picker = useWorkspacePicker(
    board,
    NO_INTERACTION,
    undefined,
    clonePath,
    { defaultChecked: false, exclude: clonePath },
  );
  const chosen = JSON.stringify(picker.chosen);
  useEffect(() => {
    onChange(JSON.parse(chosen) as RepoChoice[]);
  }, [chosen, onChange]);
  return <WorkspacePickerSection workspace={picker.view} />;
}
