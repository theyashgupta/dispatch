import { useRef } from "react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useReturnFocus } from "@/components/ui/hooks/use-return-focus";
import { LoadingButton } from "@/components/LoadingButton";
import { chatMovePromptTitle } from "@/modules/boards/domain/policy-form";

interface MoveToChatDialogProps {
  sessions: { cardId: string; title: string }[];
  pending: boolean;
  onClose: () => void;
  onMove: () => void;
}

export function MoveToChatDialog({
  sessions,
  pending,
  onClose,
  onMove,
}: MoveToChatDialogProps) {
  const returnFocus = useReturnFocus(true);
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <AlertDialogContent onCloseAutoFocus={returnFocus}>
        <AlertDialogHeader className="place-items-start text-left">
          <AlertDialogTitle>
            {chatMovePromptTitle(sessions.length)}
          </AlertDialogTitle>
          <AlertDialogDescription>
            New sessions on this board start in chat. These sessions still run
            in the terminal. Nothing moves unless you choose Switch to chat
            view.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="flex max-h-60 list-disc flex-col gap-(--space-xs) overflow-y-auto pl-(--space-lg) text-sm">
          {sessions.map(({ cardId, title }) => (
            <li key={cardId} className="wrap-anywhere">
              {title}
            </li>
          ))}
        </ul>
        <AlertDialogFooter>
          <AlertDialogCancel ref={cancelRef} variant="secondary" size="md">
            Not now
          </AlertDialogCancel>
          <LoadingButton
            variant="primary"
            loading={pending}
            onClick={() => {
              cancelRef.current?.focus();
              onMove();
            }}
          >
            Switch to chat view
          </LoadingButton>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
