import { useEffect, useRef, useState } from "react";
import { DEFAULT_BOARD_KEY } from "../../../../shared/board-key.js";
import { useDialogClose } from "@/components/ui/hooks/use-dialog-close";
import { StartDialog } from "@/modules/card-actions/components/StartDialog";
import { accountRefusalCopy } from "@/modules/card-actions/domain/account-choice";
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
  kept: string | null;
  pending: boolean;
  error: string | null;
  refusal: string | null;
  reviewAccount: string | undefined;
  onFolderChange: () => Promise<unknown>;
  onStart: (picked: ReviewStartPick) => void;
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
  refusal,
  reviewAccount,
  onFolderChange,
  onStart,
  onClose,
}: ReviewStartContainerProps) {
  const { open, requestClose, onOpenChange } = useDialogClose(onClose);
  const startRef = useRef<HTMLButtonElement>(null);
  const [touched, setTouched] = useState(false);
  const account = useStartAccount(
    DEFAULT_BOARD_KEY,
    undefined,
    false,
    () => setTouched(true),
    { account: reviewAccount },
  );
  const [submittedName, setSubmittedName] = useState("");
  const accountRefusal =
    refusal === null ? null : accountRefusalCopy(refusal, submittedName);
  const refreshAccounts = useRef(account.refresh);
  useEffect(() => {
    refreshAccounts.current = account.refresh;
  });
  useEffect(() => {
    if (accountRefusal !== null) refreshAccounts.current();
  }, [accountRefusal]);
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
      account={account.view}
      startRef={startRef}
      failure={
        error === null ? null : { variant: null, text: accountRefusal ?? error }
      }
      pending={pending}
      canStart={canStart}
      onStart={() => {
        if (pinned === null || pending) return;
        setSubmittedName(account.selectedName);
        onStart(
          buildReviewStartPick({
            clonePath: pinned,
            chosen: picker.chosen,
            accountId: account.accountId,
          }),
        );
      }}
    />
  );
}
