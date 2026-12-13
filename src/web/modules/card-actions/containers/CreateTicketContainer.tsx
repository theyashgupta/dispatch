import { useEffect, useRef, useState } from "react";
import { useRouteContext } from "@tanstack/react-router";
import { toast } from "sonner";
import { DEFAULT_BOARD_KEY } from "../../../../shared/board-key.js";
import type { BoardKey } from "../../../../shared/types.js";
import {
  CreateTicketDialog,
  type TicketPhase,
} from "@/modules/card-actions/components/CreateTicketDialog";
import {
  acceptErrorCopy,
  draftFailedCopy,
} from "@/modules/card-actions/domain/ticket-copy";
import {
  draftFields,
  ticketBoard,
} from "@/modules/card-actions/domain/ticket-fields";
import {
  useMakeTicketMutation,
  useTicketDraftQuery,
} from "@/modules/card-actions/queries/chat-ticket-queries";
import { useAppStore } from "@/components/ui/hooks/use-app-store";
import { useDialogClose } from "@/components/ui/hooks/use-dialog-close";
import { closeOverlay } from "@/components/ui/hooks/overlay-return";
import { usePastedImages } from "@/modules/card-actions/hooks/use-pasted-images";
import { useBoardListQuery } from "@/queries/board-list-queries";
import {
  useCreateLocalTicketMutation,
  useGenerateTicketDraftMutation,
} from "@/queries/cards-queries";

interface CreateTicketContainerProps {
  board: BoardKey | null;
  defaultBoard?: BoardKey;
  fromChat?: { id: string; title: string };
  onClose: () => void;
  onFromMeetingNotes: () => void;
  onOpenTicket?: (cardId: string) => void;
}

export function CreateTicketContainer({
  board,
  defaultBoard = DEFAULT_BOARD_KEY,
  fromChat,
  onClose,
  onFromMeetingNotes,
  onOpenTicket,
}: CreateTicketContainerProps) {
  const { open, requestClose, onOpenChange } = useDialogClose(onClose);
  const [pickedBoard, setPickedBoard] = useState(defaultBoard);
  const boards = useBoardListQuery().data?.boards;
  const boardOptions = (boards ?? []).filter((option) => !option.archived);
  const chosenBoard = ticketBoard(pickedBoard, boards);
  const draftMutation = useGenerateTicketDraftMutation();
  const createMutation = useCreateLocalTicketMutation(board ?? chosenBoard);
  const makeTicketMutation = useMakeTicketMutation();
  const chatDraft = useTicketDraftQuery(fromChat?.id ?? null);
  const titleRef = useRef<HTMLInputElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const [phase, setPhase] = useState<TicketPhase>(
    fromChat === undefined ? "prompt" : "review",
  );
  const [prompt, setPrompt] = useState("");
  const [generateFailed, setGenerateFailed] = useState(false);
  const [title, setTitle] = useState(fromChat?.title ?? "");
  const [description, setDescription] = useState("");
  const [draftNotice, setDraftNotice] = useState(false);
  const [editedSinceGenerate, setEditedSinceGenerate] = useState(false);
  const [acceptError, setAcceptError] = useState<string | null>(null);
  const [accepting, setAccepting] = useState(false);
  const [linkChat, setLinkChat] = useState(true);
  const [edited, setEdited] = useState(false);
  const [seeded, setSeeded] = useState(false);

  if (!seeded && chatDraft.data !== undefined) {
    setSeeded(true);
    const fields = draftFields({ title, description }, chatDraft.data, edited);
    setTitle(fields.title);
    setDescription(fields.description);
  }

  const pasted = usePastedImages();
  const imagePayload = pasted.images.map((img) => img.base64);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  async function runGenerate(direction: string, isRegenerate: boolean) {
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setPhase("generating");
    setGenerateFailed(false);
    try {
      const result = await draftMutation.mutateAsync({
        direction,
        signal: controller.signal,
        images: imagePayload,
      });
      if (result.ok) {
        setTitle(result.title);
        setDescription(result.description);
        setEditedSinceGenerate(false);
        setDraftNotice(true);
        setPhase("review");
        return;
      }
      setGenerateFailed(true);
      setPhase(isRegenerate ? "review" : "prompt");
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        setGenerateFailed(true);
      }
      setPhase(isRegenerate ? "review" : "prompt");
    }
  }

  async function handleAccept() {
    const trimmedTitle = title.trim();
    const trimmedDescription = description.trim();
    if (trimmedTitle === "" || trimmedDescription === "") return;
    setAccepting(true);
    titleRef.current?.focus();
    setAcceptError(null);
    if (fromChat !== undefined) {
      const made = await makeTicketMutation.mutateAsync({
        id: fromChat.id,
        request: {
          board: board ?? chosenBoard,
          title: trimmedTitle,
          description: trimmedDescription,
          link: linkChat,
        },
      });
      if (made.ok) {
        requestClose();
        toast("Ticket created", {
          action: {
            label: "Open ticket",
            onClick: () => onOpenTicket?.(made.cardId),
          },
        });
        return;
      }
      setAcceptError(acceptErrorCopy(made.error));
      setAccepting(false);
      return;
    }
    const result = await createMutation.mutateAsync({
      title: trimmedTitle,
      description: trimmedDescription,
      images: imagePayload,
    });
    if (result.ok) {
      requestClose();
      return;
    }
    setAcceptError(acceptErrorCopy(result.error));
    setAccepting(false);
  }

  const trimmedPrompt = prompt.trim();

  return (
    <CreateTicketDialog
      open={open}
      onOpenChange={onOpenChange}
      onCancel={requestClose}
      phase={phase}
      prompt={prompt}
      onPromptChange={setPrompt}
      onPaste={pasted.onPaste}
      images={pasted.images}
      limitHit={pasted.limitHit}
      onRemoveImage={pasted.remove}
      generateFailed={generateFailed}
      title={title}
      description={description}
      onTitleChange={(value) => {
        setTitle(value);
        setEdited(true);
        setEditedSinceGenerate(fromChat === undefined);
        setDraftNotice(false);
      }}
      onDescriptionChange={(value) => {
        setDescription(value);
        setEdited(true);
        setEditedSinceGenerate(fromChat === undefined);
        setDraftNotice(false);
      }}
      titleRef={titleRef}
      draftNotice={draftNotice}
      editedSinceGenerate={editedSinceGenerate}
      acceptError={acceptError}
      accepting={accepting}
      canGenerate={trimmedPrompt !== ""}
      canAccept={!accepting && title.trim() !== "" && description.trim() !== ""}
      onGenerate={() => void runGenerate(trimmedPrompt, false)}
      onRegenerate={() => void runGenerate(trimmedPrompt, true)}
      onCancelGenerate={() => abortControllerRef.current?.abort()}
      onAccept={() => void handleAccept()}
      onFromMeetingNotes={onFromMeetingNotes}
      boardSelect={
        board === null && boardOptions.length > 1
          ? {
              value: chosenBoard,
              options: boardOptions,
              onValueChange: setPickedBoard,
            }
          : undefined
      }
      fromChat={
        fromChat === undefined
          ? undefined
          : {
              link: linkChat,
              onLinkChange: setLinkChat,
              notice: chatDraft.isPending
                ? "Reading the chat."
                : chatDraft.isError
                  ? draftFailedCopy(chatDraft.error)
                  : null,
            }
      }
    />
  );
}

export function CreateTicketRequestContainer() {
  const { appStore } = useRouteContext({ from: "__root__" });
  const open = useAppStore(appStore, (s) => s.createTicket !== null);
  const board = useAppStore(appStore, (s) => s.createTicket?.board ?? null);
  const storeBoard = useAppStore(appStore, (s) => s.board);
  const chatId = useAppStore(appStore, (s) => s.createTicket?.fromChat?.id);
  const chatTitle = useAppStore(
    appStore,
    (s) => s.createTicket?.fromChat?.title ?? "",
  );
  if (!open) return null;
  return (
    <CreateTicketContainer
      board={board}
      defaultBoard={chatId === undefined ? DEFAULT_BOARD_KEY : storeBoard}
      {...(chatId === undefined
        ? {}
        : { fromChat: { id: chatId, title: chatTitle } })}
      onOpenTicket={appStore.openPushCard}
      onClose={() => closeOverlay(appStore, appStore.closeCreateTicket)}
      onFromMeetingNotes={() => {
        appStore.getState().overlayReturn?.focus();
        appStore.closeCreateTicket();
        appStore.openMeetingNotes();
      }}
    />
  );
}
