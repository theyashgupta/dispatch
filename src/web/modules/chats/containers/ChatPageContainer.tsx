import { HANDOFF_COMMAND_REASON } from "../../../../shared/chats.js";
import { useMemo } from "react";
import { useRouteContext, useRouter } from "@tanstack/react-router";
import { providerLabel } from "../../../../shared/model-picker.js";
import { pageLocation } from "../../../../shared/route.js";
import { useAppStore } from "@/components/ui/hooks/use-app-store";
import { ChatDeleteDialog } from "@/modules/chats/components/ChatDeleteDialog";
import { ChatHeader } from "@/modules/chats/components/ChatHeader";
import { ChatLayout } from "@/modules/chats/components/ChatLayout";
import { ChatLoadState } from "@/modules/chats/components/ChatLoadState";
import {
  chatFolderText,
  PERMISSION_LABELS,
} from "@/modules/chats/domain/chat-home";
import { chatHeaderLinks } from "@/modules/chats/domain/chat-links";
import { ClearContextDialog } from "@/components/chat/ClearContextDialog";
import { chatCard } from "@/modules/chats/domain/chat-state";
import { useClearContext } from "@/queries/use-clear-context";
import { useChatQuery } from "@/modules/chats/queries/chats-queries";
import { ChatContainer } from "./ChatContainer";
import { useChatActions } from "./use-chat-actions";

interface ChatPageContainerProps {
  id: string;
}

export function ChatPageContainer({ id }: ChatPageContainerProps) {
  const router = useRouter();
  const { appStore } = useRouteContext({ from: "__root__" });
  const boardKey = useAppStore(appStore, (s) => s.board);
  const query = useChatQuery(id);
  const actions = useChatActions(id);
  const chat = query.data;
  const owner = useMemo(() => ({ chatId: id }), [id]);
  const clear = useClearContext({
    fallbackAgentLabel: providerLabel(chat?.provider),
    owner,
    cardOf: (turn) => (chat === undefined ? null : chatCard(chat, turn)),
    shown: chat !== undefined,
  });
  const deleteDialog = actions.deleteDialog && (
    <ChatDeleteDialog {...actions.deleteDialog} />
  );
  if (chat === undefined) {
    return (
      <ChatLayout header={null}>
        <ChatLoadState
          failed={query.isError}
          onRetry={() => void query.refetch()}
          onNewChat={() =>
            void router.navigate({
              href: pageLocation({ page: "chat" }, boardKey),
            })
          }
        />
        {deleteDialog}
      </ChatLayout>
    );
  }
  return (
    <ChatLayout
      header={
        <ChatHeader
          title={chat.title}
          folder={chatFolderText(chat)}
          branch={chat.worktree?.branch}
          permission={PERMISSION_LABELS[chat.permissionMode]}
          pinned={chat.pinnedAt !== undefined}
          renaming={actions.renamingId === chat.id}
          onRename={() => actions.startRename(chat.id)}
          onSaveTitle={(title) => actions.saveTitle(chat.id, title)}
          onCancelRename={actions.cancelRename}
          onTogglePin={() => actions.togglePin(chat)}
          onMakeTicket={() => actions.makeTicket(chat)}
          onDelete={() => actions.askDelete(chat)}
          links={chatHeaderLinks(chat.links)}
          onOpenLink={appStore.openPushCard}
          onClearContext={clear.onRequest}
          clearDisabledReason={
            chat.pendingSwitch ? HANDOFF_COMMAND_REASON : clear.disabledReason
          }
          onNewChat={() =>
            void router.navigate({
              to: "/chat/{-$id}",
              search: {
                folder: chat.scratch ? undefined : chat.folder,
                model: chat.modelChoice?.model,
                effort: chat.modelChoice?.effort,
                account: chat.claudeAccountId,
              },
            })
          }
        />
      }
    >
      <ChatContainer key={chat.id} chat={chat} />
      {deleteDialog}
      <ClearContextDialog confirm={clear.confirm} />
    </ChatLayout>
  );
}
