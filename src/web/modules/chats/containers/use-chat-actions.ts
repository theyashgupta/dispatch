import { useState } from "react";
import { useRouteContext, useRouter } from "@tanstack/react-router";
import { toast } from "sonner";
import type { ChatSummary } from "../../../../shared/chats.js";
import { pageLocation } from "../../../../shared/route.js";
import { useAppStore } from "@/components/ui/hooks/use-app-store";
import { chatMark } from "@/modules/chats/domain/chat-state";
import type { ChatRefusal } from "@/modules/chats/queries/chats-api";
import {
  useChatScratchQuery,
  useDeleteChatMutation,
  useUpdateChatMutation,
} from "@/modules/chats/queries/chats-queries";

type ChatRef = Pick<
  ChatSummary,
  "id" | "title" | "folder" | "scratch" | "state" | "pinnedAt"
>;

/** The text of a refused chat change for the person. */
function refusalText(refusal: ChatRefusal): string {
  return refusal.message ?? refusal.reason ?? "The request failed.";
}

/**
 * The rename, pin and delete state and handlers of the chat rows of one region.
 *
 * @remarks A delete of the chat that is open moves the page to the chat home, so the page never
 * shows a chat that is gone.
 */
export function useChatActions(activeId: string | null) {
  const router = useRouter();
  const { appStore } = useRouteContext({ from: "__root__" });
  const boardKey = useAppStore(appStore, (s) => s.board);
  const update = useUpdateChatMutation();
  const remove = useDeleteChatMutation();
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ChatRef | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const scratch = useChatScratchQuery(
    deleteTarget?.scratch === true ? deleteTarget.id : null,
  );

  const saveTitle = async (id: string, title: string) => {
    setRenamingId(null);
    const result = await update.mutateAsync({ id, request: { title } });
    if (!result.ok) toast.error(`Rename failed. ${refusalText(result)}`);
  };

  const togglePin = async (chat: ChatRef) => {
    const pinned = chat.pinnedAt === undefined;
    const result = await update.mutateAsync({
      id: chat.id,
      request: { pinned },
    });
    if (!result.ok) {
      toast.error(`${pinned ? "Pin" : "Unpin"} failed. ${refusalText(result)}`);
    }
  };

  const confirmDelete = async () => {
    if (deleteTarget === null) return;
    setDeleteError(null);
    const result = await remove.mutateAsync(deleteTarget.id);
    if (!result.ok) {
      setDeleteError(`The chat was not deleted. ${refusalText(result)}`);
      return;
    }
    setDeleteTarget(null);
    if (deleteTarget.id === activeId) {
      void router.navigate({ href: pageLocation({ page: "chat" }, boardKey) });
    }
  };

  return {
    renamingId,
    startRename: setRenamingId,
    cancelRename: () => setRenamingId(null),
    saveTitle: (id: string, title: string) => void saveTitle(id, title),
    togglePin: (chat: ChatRef) => void togglePin(chat),
    askDelete: (chat: ChatRef) => {
      setDeleteError(null);
      setDeleteTarget(chat);
    },
    deleteDialog:
      deleteTarget === null
        ? null
        : {
            chat: {
              ...deleteTarget,
              mark: chatMark(deleteTarget.state),
              files: scratch.data?.files ?? null,
            },
            pending: remove.isPending,
            error: deleteError,
            onClose: () => setDeleteTarget(null),
            onDelete: () => void confirmDelete(),
          },
  };
}
