import { useRef, useState } from "react";
import { useRouteContext, useRouter } from "@tanstack/react-router";
import { DEFAULT_BOARD_KEY } from "../../../../shared/board-key.js";
import { actionablePinnedCard } from "../../../../shared/pinned-card.js";
import { pageLocation } from "../../../../shared/route.js";
import type { Card } from "../../../../shared/types.js";
import { StartDialog } from "@/modules/card-actions/components/StartDialog";
import { useStartFlow } from "./use-start-flow";
import { startFailure } from "@/modules/card-actions/domain/start-copy";
import { buildStartCardRequest } from "@/modules/card-actions/domain/start-request";
import { useDialogClose } from "@/components/ui/hooks/use-dialog-close";
import { useAppStore } from "@/components/ui/hooks/use-app-store";
import { useBoardSnapshot } from "@/queries/board-snapshot-queries";
import { useStartCardMutation } from "@/queries/cards-queries";

interface StartContainerProps {
  card: Card;
  newSession?: boolean;
  extraDirection?: string;
  playbookTag?: string;
  playbook?: string;
  onClose: () => void;
  onEditPlaybooks: () => void;
}

export function StartContainer({
  card,
  newSession,
  extraDirection: initialExtraDirection,
  playbookTag,
  playbook,
  onClose,
  onEditPlaybooks,
}: StartContainerProps) {
  const { open, requestClose, onOpenChange } = useDialogClose(onClose);
  const start = useStartCardMutation();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [extraDirection, setExtraDirection] = useState(
    initialExtraDirection ?? card.extraDirection ?? "",
  );
  const [inherit, setInherit] = useState(false);

  const flow = useStartFlow({
    board: card.boardKey ?? DEFAULT_BOARD_KEY,
    open,
    requestClose,
    pending: start.isPending,
    allowNoRepository: true,
    playbookTag,
    playbook,
    preferredFolder: card.reviewPr?.repoPath ?? null,
    focusRef: textareaRef,
    cardAccount: card.claudeAccountId,
    cardPinned: card.accountPinned === true,
    send: (picks) =>
      start.mutateAsync(
        buildStartCardRequest({
          cardId: card.id,
          extraDirection,
          folder: picks.folder,
          repos: picks.repos,
          playbook: picks.playbook,
          newSession: newSession === true,
          inherit,
          activeSessionId: card.activeSessionId,
          accountId: picks.accountId,
        }),
      ),
    toFailure: startFailure,
  });

  return (
    <StartDialog
      open={open}
      onOpenChange={onOpenChange}
      onCancel={requestClose}
      title={card.identifier}
      workspace={flow.workspace.view}
      account={flow.account}
      ticket={{
        card,
        newSession: newSession === true,
        inherit,
        onInheritChange: setInherit,
        playbook: flow.playbook.view,
        onEditPlaybooks,
        extraDirection,
        onExtraDirectionChange: setExtraDirection,
        textareaRef,
      }}
      failure={flow.failure}
      pending={start.isPending}
      canStart={flow.canStart}
      onStart={() => void flow.start()}
    />
  );
}

export function StartRequestContainer() {
  const { appStore } = useRouteContext({ from: "__root__" });
  const router = useRouter();
  const boardKey = useAppStore(appStore, (s) => s.board);
  const splitBoard = useAppStore(appStore, (s) => s.splitBoard);
  const doneLimit = useAppStore(appStore, (s) => s.doneLimit);
  const board = useBoardSnapshot(boardKey, doneLimit);
  const splitSnapshot = useBoardSnapshot(splitBoard ?? boardKey, doneLimit);
  const request = useAppStore(appStore, (s) => s.start);
  const pinned = useAppStore(appStore, (s) => s.pinned);
  const card =
    board?.cards.find((c) => c.id === request?.cardId) ??
    (splitBoard === null
      ? undefined
      : splitSnapshot?.cards.find((c) => c.id === request?.cardId)) ??
    actionablePinnedCard(request?.cardId, pinned);
  if (card == null || request == null) return null;
  return (
    <StartContainer
      key={`${request.cardId}:${request.newSession === true ? "new" : "start"}`}
      card={card}
      newSession={request.newSession === true}
      extraDirection={request.extraDirection}
      playbookTag={request.playbookTag}
      playbook={request.playbook}
      onClose={appStore.closeStart}
      onEditPlaybooks={() => {
        appStore.closeStart();
        void router.navigate({
          href: pageLocation({ page: "playbooks" }, boardKey),
        });
      }}
    />
  );
}
