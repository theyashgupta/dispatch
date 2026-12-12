import { ConfirmDialog } from "@/components/ConfirmDialog";
import type { ChatMark } from "@/modules/chats/domain/chat-state";
import { deleteChatCopy } from "@/modules/chats/domain/chat-history";

interface ChatDeleteDialogProps {
  chat: {
    title: string;
    folder: string;
    scratch: boolean;
    mark: ChatMark | null;
    files: number | null;
  };
  pending: boolean;
  confirmDisabled: boolean;
  error: string | null;
  onClose: () => void;
  onDelete: () => void;
}

export function ChatDeleteDialog({
  chat,
  pending,
  confirmDisabled,
  error,
  onClose,
  onDelete,
}: ChatDeleteDialogProps) {
  const copy = deleteChatCopy(chat);
  return (
    <ConfirmDialog
      label="Delete chat"
      title={copy.title}
      description={copy.description}
      descriptionClassName="wrap-anywhere"
      error={error}
      cancelLabel="Cancel"
      confirmLabel="Delete chat"
      confirmVariant="danger"
      pending={pending}
      confirmDisabled={confirmDisabled}
      onClose={onClose}
      onConfirm={onDelete}
    />
  );
}
