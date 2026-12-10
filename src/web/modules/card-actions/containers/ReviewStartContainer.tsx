import { useEffect, useRef, useState } from "react";
import { DEFAULT_BOARD_KEY } from "../../../../shared/board-key.js";
import { useDialogClose } from "@/components/ui/hooks/use-dialog-close";
import { StartDialog } from "@/modules/card-actions/components/StartDialog";
import type { RepoChoice } from "@/modules/card-actions/domain/start-request";
import { pinnedRepoPath } from "@/modules/card-actions/domain/workspace-picker";
import { useWorkspacePicker } from "./use-workspace-picker";

interface ReviewStartContainerProps {
  title: string;
  repository: string;
  base: string;
  clones: string[] | null;
  kept: string | null;
  pending: boolean;
  error: string | null;
  onFolderChange: () => Promise<unknown>;
  onStart: (picked: { clonePath: string; extraRepos: RepoChoice[] }) => void;
  onClose: () => void;
}

export function ReviewStartContainer({
  title,
  repository,
  base,
  clones,
  kept,
  pending,
  error,
  onFolderChange,
  onStart,
  onClose,
}: ReviewStartContainerProps) {
  const { open, requestClose, onOpenChange } = useDialogClose(onClose);
  const startRef = useRef<HTMLButtonElement>(null);
  const [touched, setTouched] = useState(false);
  const picker = useWorkspacePicker(
    DEFAULT_BOARD_KEY,
    () => setTouched(true),
    undefined,
    kept,
    { defaultChecked: false },
  );
  const { selectedFolder, folders, repos } = picker.view;
  const folderKey = `${selectedFolder ?? ""}\n${folders.length}`;
  const [checkedKey, setCheckedKey] = useState<string | null>(null);
  const freshClones = checkedKey === folderKey ? clones : null;
  const pinned = pinnedRepoPath(repos, freshClones, kept);
  const canStart = pinned !== null && !pending;

  const onFolderChangeRef = useRef(onFolderChange);
  useEffect(() => {
    onFolderChangeRef.current = onFolderChange;
  });
  useEffect(() => {
    void onFolderChangeRef.current().then(() => setCheckedKey(folderKey));
  }, [folderKey]);
  useEffect(() => {
    if (canStart && !touched) startRef.current?.focus();
  }, [canStart, touched]);

  const noClone =
    selectedFolder !== null &&
    repos !== null &&
    freshClones !== null &&
    pinned === null;

  return (
    <StartDialog
      open={open}
      onOpenChange={onOpenChange}
      onCancel={requestClose}
      title={title}
      ariaLabel="Start review"
      workspace={{
        ...picker.view,
        pinned:
          pinned === null
            ? null
            : { path: pinned, base, label: "This pull request" },
      }}
      notice={
        noClone ? (
          <p className="m-0 text-sm text-muted-foreground">
            No repository in this folder has {repository} as its origin. Select
            or add the folder that holds it.
          </p>
        ) : null
      }
      startRef={startRef}
      failure={error === null ? null : { variant: null, text: error }}
      pending={pending}
      canStart={canStart}
      onStart={() => {
        if (pinned === null || pending) return;
        onStart({
          clonePath: pinned,
          extraRepos: picker.chosen.filter((r) => r.path !== pinned),
        });
      }}
    />
  );
}
