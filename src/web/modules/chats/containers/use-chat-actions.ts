import { useEffect, useRef, useState } from "react";
import { useRouteContext, useRouter } from "@tanstack/react-router";
import { useUnsentCount } from "@/queries/chat-queue-queries";
import { toast } from "sonner";
import type { ChatSummary } from "../../../../shared/chats.js";
import { pageLocation } from "../../../../shared/route.js";
import { useAppStore } from "@/components/ui/hooks/use-app-store";
import { openOverlay } from "@/components/ui/hooks/overlay-return";
import {
  worktreeFailure,
  type WorktreeCheck,
  type WorktreeDelete,
} from "../domain/chat-worktree.js";
import { chatMark } from "@/modules/chats/domain/chat-state";
import type { ChatRefusal } from "@/modules/chats/queries/chats-api";
import {
  useChatScratchQuery,
  useChatWorktreeQuery,
  useDeleteChatMutation,
  useUpdateChatMutation,
} from "@/modules/chats/queries/chats-queries";

type ChatRef = Pick<
  ChatSummary,
  | "id"
  | "provider"
  | "title"
  | "folder"
  | "scratch"
  | "worktree"
  | "state"
  | "pinnedAt"
>;

function refusalText(refusal: ChatRefusal): string {
  return refusal.message ?? refusal.reason ?? "The request failed.";
}

/** The rename, pin and delete state and handlers of the chat rows of one region. See docs/adr/chat-deletion.md. */
export function useChatActions(activeId: string | null) {
  const router = useRouter();
  const { appStore } = useRouteContext({ from: "__root__" });
  const boardKey = useAppStore(appStore, (s) => s.board);
  const update = useUpdateChatMutation();
  const activeRef = useRef(activeId);
  useEffect(() => {
    activeRef.current = activeId;
  });
  const remove = useDeleteChatMutation(async (id) => {
    if (id !== activeRef.current) return;
    await router.navigate({ href: pageLocation({ page: "chat" }, boardKey) });
  });
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const pinningRef = useRef(new Set<string>());
  const [pinningIds, setPinningIds] = useState<ReadonlySet<string>>(new Set());
  const [deleteTarget, setDeleteTarget] = useState<ChatRef | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const unsent = useUnsentCount(deleteTarget?.id);
  const scratch = useChatScratchQuery(
    deleteTarget?.scratch === true ? deleteTarget.id : null,
  );
  const worktree = useChatWorktreeQuery(
    deleteTarget?.worktree ? deleteTarget.id : null,
  );
  const status: WorktreeCheck = worktree.isError
    ? "error"
    : worktree.isFetching
      ? "loading"
      : (worktree.data ?? "loading");
  const countMissing =
    deleteTarget?.scratch === true && scratch.data === undefined;

  const saveTitle = async (id: string, title: string) => {
    setRenamingId(null);
    const result = await update.mutateAsync({ id, request: { title } });
    if (!result.ok) toast.error(`Rename failed. ${refusalText(result)}`);
  };

  const pinDone = (id: string) => {
    pinningRef.current.delete(id);
    setPinningIds(new Set(pinningRef.current));
  };

  const togglePin = async (chat: ChatRef) => {
    if (pinningRef.current.has(chat.id)) return;
    const pinned = chat.pinnedAt === undefined;
    pinningRef.current.add(chat.id);
    setPinningIds(new Set(pinningRef.current));
    const result = await update
      .mutateAsync({ id: chat.id, request: { pinned } })
      .finally(() => pinDone(chat.id));
    if (!result.ok) {
      toast.error(`${pinned ? "Pin" : "Unpin"} failed. ${refusalText(result)}`);
    }
  };

  const confirmDelete = async (choice?: WorktreeDelete) => {
    if (deleteTarget === null) return;
    setDeleteError(null);
    const result = await remove.mutateAsync(
      choice && deleteTarget.worktree
        ? { id: deleteTarget.id, ...choice }
        : deleteTarget.id,
    );
    if (!result.ok) {
      if (
        result.error === "worktree-dirty" ||
        result.error === "worktree-unknown"
      ) {
        await worktree.refetch();
      }
      setDeleteError(
        `The chat was not deleted. ${worktreeFailure(result.error, choice?.discard, result) ?? refusalText(result)}`,
      );
      return;
    }
    if (result.worktree === "kept" && worktree.data?.state !== "missing")
      toast.message(`The worktree stays in ${deleteTarget.folder}.`);
    setDeleteTarget(null);
  };

  return {
    renamingId,
    pinningIds,
    startRename: setRenamingId,
    cancelRename: () => setRenamingId(null),
    saveTitle: (id: string, title: string) => void saveTitle(id, title),
    togglePin: (chat: ChatRef) => void togglePin(chat),
    makeTicket: (chat: ChatRef) =>
      openOverlay(appStore, () =>
        appStore.openCreateTicket(null, { id: chat.id, title: chat.title }),
      ),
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
              unsent,
              mark: chatMark(deleteTarget.state),
              files: scratch.data === undefined ? 0 : scratch.data.files,
            },
            status,
            pending: remove.isPending,
            confirmDisabled: countMissing,
            error:
              deleteError ??
              (countMissing && scratch.isError
                ? "Dispatch could not read the scratch folder. Close this and try again."
                : null),
            onClose: () => setDeleteTarget(null),
            onDelete: (choice?: WorktreeDelete) => void confirmDelete(choice),
          },
  };
}
