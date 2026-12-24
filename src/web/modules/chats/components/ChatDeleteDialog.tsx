import { useState } from "react";
import type { ChatWorktree } from "../../../../shared/chats.js";
import { DEFAULT_AGENT_LABEL } from "../../../../shared/stream-session.js";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import type { ChatMark } from "@/modules/chats/domain/chat-state";
import { deleteChatCopy } from "@/modules/chats/domain/chat-history";
import {
  worktreeDeleteState,
  type WorktreeCheck,
  type WorktreeDelete,
} from "../domain/chat-worktree.js";

interface ChatDeleteDialogProps {
  chat: {
    title: string;
    folder: string;
    scratch: boolean;
    mark: ChatMark | null;
    unsent?: number;
    files: number | null;
    worktree?: ChatWorktree;
  };
  status: WorktreeCheck;
  pending: boolean;
  confirmDisabled: boolean;
  error: string | null;
  onClose: () => void;
  onDelete: (choice?: WorktreeDelete) => void;
}

export function ChatDeleteDialog({
  chat,
  status,
  pending,
  confirmDisabled,
  error,
  onClose,
  onDelete,
}: ChatDeleteDialogProps) {
  const [choice, setChoice] = useState<WorktreeDelete["worktree"]>("keep");
  const [approved, setApproved] = useState<number | null>(null);
  const view = worktreeDeleteState(status, choice, approved);
  const copy = chat.worktree
    ? {
        title: "Delete this chat?",
        description: `${chat.mark ? `${DEFAULT_AGENT_LABEL} stops first. ` : ""}Dispatch deletes the chat "${chat.title}". This cannot be undone. ${view.missingNotice ? "The conversation file stays." : `The conversation file and the branch ${chat.worktree.branch} stay.`}`,
      }
    : deleteChatCopy(chat);
  return (
    <ConfirmDialog
      label="Delete chat"
      title={copy.title}
      description={
        chat.unsent
          ? `${copy.description} Messages that were not sent are deleted too: ${chat.unsent}.`
          : copy.description
      }
      descriptionClassName="wrap-anywhere"
      scrollBody={!!chat.worktree}
      error={error}
      cancelLabel="Cancel"
      confirmLabel="Delete chat"
      confirmVariant="danger"
      pending={pending}
      confirmDisabled={confirmDisabled || (!!chat.worktree && view.disabled)}
      onClose={onClose}
      onConfirm={() => {
        if (chat.worktree) {
          if (view.disabled) return;
          setApproved(null);
          onDelete(view.request);
        } else onDelete();
      }}
    >
      {chat.worktree && (
        <>
          {view.missingNotice ? (
            <p className="text-sm text-muted-foreground">
              {view.missingNotice}
            </p>
          ) : (
            <>
              <p className="text-sm wrap-anywhere text-muted-foreground">
                Worktree folder: {chat.folder}
              </p>
              <RadioGroup
                aria-label="Worktree"
                className="max-sm:gap-0"
                disabled={pending}
                value={choice}
                onValueChange={(next) => {
                  setChoice(next === "remove" ? "remove" : "keep");
                  setApproved(null);
                }}
              >
                <Label className="min-h-11 w-full cursor-pointer sm:min-h-6">
                  <RadioGroupItem value="keep" />
                  Keep the worktree
                </Label>
                <Label className="min-h-11 w-full cursor-pointer sm:min-h-6">
                  <RadioGroupItem
                    value="remove"
                    disabled={view.reason !== null}
                  />
                  Remove the worktree
                </Label>
              </RadioGroup>
            </>
          )}
          {view.reason && (
            <p className="text-sm text-muted-foreground">{view.reason}</p>
          )}
          {view.warning && (
            <p className="text-sm text-foreground">{view.warning}</p>
          )}
          {view.label && (
            <Label className="min-h-11 w-full cursor-pointer leading-5 sm:min-h-6">
              <Checkbox
                disabled={pending}
                checked={view.confirmed}
                onCheckedChange={(checked) =>
                  setApproved(checked === true ? view.count : null)
                }
              />
              {view.label}
            </Label>
          )}
        </>
      )}
    </ConfirmDialog>
  );
}
