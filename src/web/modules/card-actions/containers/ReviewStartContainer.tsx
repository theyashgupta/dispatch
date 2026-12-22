import { type ReactNode, useEffect, useRef, useState } from "react";
import type { BoardKey } from "../../../../shared/types.js";
import { DEFAULT_BOARD_KEY } from "../../../../shared/board-key.js";
import { useDialogClose } from "@/components/ui/hooks/use-dialog-close";
import { StartDialog } from "@/modules/card-actions/components/StartDialog";
import {
  buildReviewStartPick,
  type ReviewStartPick,
} from "@/modules/card-actions/domain/start-request";
import { pinnedRepoPath } from "@/modules/card-actions/domain/workspace-picker";
import { useStartAccount } from "./use-start-account";
import { useWorkspacePicker } from "./use-workspace-picker";

interface ReviewStartContainerProps {
  title: string;
  repository: string;
  base: string;
  clones: string[] | null;
  contextBoard?: BoardKey;
  kept: string | null;
  pending: boolean;
  error: string | null;
  refusal: string | null;
  reviewAccount: string | undefined;
  limitedAccountId?: string;
  fields?: ReactNode;
  extraRepos?: ReviewStartPick["extraRepos"];
  onFolderChange: () => Promise<unknown>;
  onStart: (picked: ReviewStartPick, isOpen: () => boolean) => void;
  onClose: () => void;
}

export function ReviewStartContainer({
  title,
  repository,
  base,
  clones,
  contextBoard,
  kept,
  pending,
  error,
  refusal,
  reviewAccount,
  limitedAccountId,
  fields,
  extraRepos,
  onFolderChange,
  onStart,
  onClose,
}: ReviewStartContainerProps) {
  const { open, requestClose } = useDialogClose(onClose);
  const dismissed = useRef(false);
  function dismiss() {
    dismissed.current = true;
    requestClose();
  }
  const startRef = useRef<HTMLButtonElement>(null);
  const [touched, setTouched] = useState(false);
  const account = useStartAccount(
    DEFAULT_BOARD_KEY,
    undefined,
    false,
    () => setTouched(true),
    { account: reviewAccount, limitedAccountId },
  );
  const accountRefusal = refusal?.startsWith("account-") ? refusal : null;
  const refreshAccounts = useRef(account.refresh);
  useEffect(() => {
    refreshAccounts.current = account.refresh;
  });
  useEffect(() => {
    if (accountRefusal !== null) refreshAccounts.current();
  }, [accountRefusal]);
  const [board, setBoard] = useState<BoardKey | null>(null);
  if (board === null && extraRepos && clones !== null) {
    setBoard(contextBoard ?? DEFAULT_BOARD_KEY);
  }
  const picker = useWorkspacePicker(
    board ?? DEFAULT_BOARD_KEY,
    () => setTouched(true),
    undefined,
    kept,
    {
      defaultChecked: false,
      initial: extraRepos,
      checkingClones: clones === null,
    },
  );
  const { selectedFolder, folders, repos } = picker.view;
  const folderKey = `${selectedFolder ?? ""}\n${folders.length}`;
  const [checkedKey, setCheckedKey] = useState<string | null>(null);
  const freshClones = checkedKey === folderKey ? clones : null;
  const pinned = pinnedRepoPath(picker.folderRepos, freshClones, kept);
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
      onOpenChange={(next) => {
        if (!next) dismiss();
      }}
      onCancel={dismiss}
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
        picker.contextError ? (
          <p role="alert">
            Could not check the workspace repositories. Close the dialog and try
            again.
          </p>
        ) : noClone ? (
          <p className="m-0 text-sm text-muted-foreground">
            No repository in this folder has {repository} as its origin. Select
            or add the folder that holds it.
          </p>
        ) : null
      }
      account={account.view}
      fields={fields}
      limitNotice={account.limitNotice}
      startRef={startRef}
      failure={error === null ? null : { variant: null, text: error }}
      pending={pending}
      canStart={canStart}
      onStart={() => {
        if (pinned === null || pending) return;
        onStart(
          buildReviewStartPick({
            clonePath: pinned,
            chosen: picker.chosen,
            accountId: account.accountId,
          }),
          () => !dismissed.current,
        );
      }}
    />
  );
}
