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
 * @remarks A delete of the chat that is open moves the page to the chat home before the cache drops
 * the chat, so the page never shows a chat that is gone or a failed load. A second pin of a chat
 * is refused until the first one is done, because it reads the pin state from the list.
 */
export function useChatActions(activeId: string | null) {
  const router = useRouter();
  const { appStore } = useRouteContext({ from: "__root__" });
  const boardKey = useAppStore(appStore, (s) => s.board);
  const update = useUpdateChatMutation();
  const remove = useDeleteChatMutation(async (id) => {
    if (id !== activeId) return;
    await router.navigate({ href: pageLocation({ page: "chat" }, boardKey) });
  });
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [pinningIds, setPinningIds] = useState<ReadonlySet<string>>(new Set());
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

  const pinDone = (id: string) =>
    setPinningIds((ids) => new Set([...ids].filter((p) => p !== id)));

  const togglePin = async (chat: ChatRef) => {
    if (pinningIds.has(chat.id)) return;
    const pinned = chat.pinnedAt === undefined;
    setPinningIds((ids) => new Set(ids).add(chat.id));
    const result = await update
      .mutateAsync({ id: chat.id, request: { pinned } })
      .finally(() => pinDone(chat.id));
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
  };

  return {
    renamingId,
    pinningIds,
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
              files: scratch.data === undefined ? 0 : scratch.data.files,
            },
            pending: remove.isPending,
            error: deleteError,
            onClose: () => setDeleteTarget(null),
            onDelete: () => void confirmDelete(),
          },
  };
}
