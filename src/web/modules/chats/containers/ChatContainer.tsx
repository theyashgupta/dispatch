import { useEffect, useMemo, useRef, useState } from "react";
import type { ChatDetail } from "../../../../shared/chats.js";
import type { StreamAnswer } from "../../../../shared/stream-session.js";
import { withPendingSend } from "../../../../shared/chat-groups.js";
import { chatEvents } from "../../../../shared/chat-merge.js";
import { chatStatus, formatNotice } from "../../../../shared/chat-view.js";
import {
  composerState,
  UNCONFIRMED_NOTE,
} from "../../../../shared/composer-state.js";
import {
  accountResultNote,
  composerAccountView,
  type ComposerAccountNote,
} from "../../../../shared/composer-account.js";
import type { ComposerAccount } from "@/components/chat/ComposerAccountControl";
import { useAccountsQuery } from "@/queries/accounts-queries";
import {
  modelDisabledReason,
  modelFailureCopy,
  modelResultCopy,
} from "../../../../shared/composer-model.js";
import {
  pickerProviders,
  pickerSelection,
  pickToChoice,
} from "../../../../shared/model-picker.js";
import {
  queuedHint,
  streamActionFailureCopy,
  streamNotice,
} from "../../../../shared/stream-chat.js";
import {
  SessionChat,
  type SessionChatStream,
} from "@/components/chat/SessionChat";
import type { ComposerModel } from "@/components/chat/ComposerModelControl";
import {
  CHAT_EMPTY,
  chatCard,
  chatNoticeLabel,
  chatSendFailureCopy,
  chatSessionId,
  firstSendPending,
} from "@/modules/chats/domain/chat-state";
import {
  useChatFirstSend,
  useMoveChatAccountMutation,
  useRefreshChat,
} from "@/modules/chats/queries/chats-queries";
import {
  useRefreshSessionModel,
  useRefreshStreamStatus,
  useSessionModelMutation,
  useSessionModelQuery,
  useStreamAnswerMutation,
  useStreamInterruptMutation,
  useStreamStatusQuery,
} from "@/queries/stream-queries";
import {
  useSendInputMutation,
  useTranscriptQuery,
  useTranscriptStream,
} from "@/queries/transcript-queries";

interface ChatContainerProps {
  chat: ChatDetail;
}

export function ChatContainer({ chat }: ChatContainerProps) {
  const owner = useMemo(() => ({ chatId: chat.id }), [chat.id]);
  const sessionId = chatSessionId(chat.id);
  const status = useStreamStatusQuery(
    chatCard(chat, undefined),
    true,
    owner,
  ).data;
  const card = chatCard(chat, status?.turn);
  const unsent = status?.unsent ?? null;
  const preset = useMemo(() => (unsent ? { text: unsent } : null), [unsent]);

  const transcript = useTranscriptQuery(owner, sessionId);
  useTranscriptStream(
    owner,
    sessionId,
    true,
    status?.alive === true,
    transcript.data !== undefined,
  );
  const send = useSendInputMutation();
  const refreshStream = useRefreshStreamStatus();
  const refreshChat = useRefreshChat();
  const answer = useStreamAnswerMutation();
  const interrupt = useStreamInterruptMutation();
  const modelState = useSessionModelQuery(card, true, owner).data;
  const refreshModel = useRefreshSessionModel();
  const chooseModel = useSessionModelMutation();
  const [feedback, setFeedback] = useState<{
    text: string;
    error: boolean;
  } | null>(null);
  const [answerError, setAnswerError] =
    useState<SessionChatStream["answerError"]>(null);
  const [answers, setAnswers] = useState<Record<string, StreamAnswer>>({});
  const [modelNote, setModelNote] = useState<ComposerModel["note"]>(null);
  const accounts = useAccountsQuery().data?.accounts;
  const moveAccount = useMoveChatAccountMutation();
  const [accountNote, setAccountNote] = useState<ComposerAccountNote | null>(
    null,
  );
  const composer = composerState(card, status);

  const lastTurn = useRef(status?.turn);
  useEffect(() => {
    if (lastTurn.current !== undefined && lastTurn.current !== status?.turn) {
      void refreshChat(chat.id);
    }
    lastTurn.current = status?.turn;
  }, [status?.turn, refreshChat, chat.id]);

  const firstSend = useChatFirstSend(chat.id);
  const firstText = firstSend.text;
  const pages = transcript.data?.pages;
  const hasOlder = transcript.hasNextPage;
  const ended = status?.alive === false && status.notice !== null;
  const first = useMemo(() => {
    const transcriptEvents = chatEvents(pages ?? []);
    const pending = firstSendPending(
      firstText,
      transcriptEvents,
      hasOlder,
      ended,
    );
    return {
      pending: pending !== null,
      events: withPendingSend(transcriptEvents, pending),
    };
  }, [pages, firstText, hasOlder, ended]);
  const events = first.events;
  const firstLanded =
    firstText !== null && pages !== undefined && !first.pending;
  const forgetFirst = firstSend.forget;
  useEffect(() => {
    if (firstLanded) forgetFirst();
  }, [firstLanded, forgetFirst]);
  const newest = pages?.[0];
  const running = status?.turn === "running";

  const stream: SessionChatStream = {
    requests: status?.requests ?? [],
    answering: answer.isPending ? answer.variables.requestId : null,
    answerError,
    onAnswer: (requestId, choice) => {
      setAnswerError(null);
      const toolUseId = status?.requests.find(
        (r) => r.id === requestId,
      )?.toolUseId;
      void answer
        .mutateAsync({ cardId: owner, requestId, answer: choice })
        .then((result) => {
          void refreshChat(chat.id);
          if (!result.ok) {
            setAnswerError({
              requestId,
              text: streamActionFailureCopy(result),
            });
            return;
          }
          if (toolUseId !== undefined) {
            setAnswers((prev) => ({ ...prev, [toolUseId]: choice }));
          }
        });
    },
    notice: streamNotice(card, status),
    noticeLabel: chatNoticeLabel(status),
    stop: running
      ? {
          pending: interrupt.isPending,
          onStop: () => {
            void interrupt.mutateAsync({ cardId: owner });
          },
        }
      : null,
    hint: queuedHint(status?.queued ?? 0),
    terminalAction: null,
    terminalPending: false,
    terminalError: null,
    onTerminalAction: () => {},
  };

  const model: ComposerModel | null =
    modelState === undefined
      ? null
      : {
          providers: pickerProviders(modelState),
          selection: pickerSelection(modelState),
          disabledReason: modelDisabledReason({
            composer,
            turnRunning: running,
            busy: modelState.busy,
          }),
          pending: chooseModel.isPending,
          note: modelNote,
          onOpen: () => {
            void refreshModel(owner);
          },
          onPick: (pick) => {
            const choice = pickToChoice(pick, modelState);
            if (choice === null) return;
            setModelNote(null);
            void chooseModel
              .mutateAsync({ cardId: owner, choice })
              .then((result) => {
                setModelNote(
                  result.ok
                    ? { text: modelResultCopy(result.result), error: false }
                    : { text: modelFailureCopy(result), error: true },
                );
              });
          },
        };

  const accountView = composerAccountView({
    accounts,
    sessionId,
    accountId: chat.claudeAccountId,
    pendingId: chat.pendingClaudeAccountId,
    now: new Date(),
  });
  const account: ComposerAccount | null = accountView.hidden
    ? null
    : {
        options: accountView.options,
        selectedId: accountView.selectedId,
        selectedName: accountView.selectedName,
        pending: moveAccount.isPending,
        notes: [
          ...(accountView.pendingLine === null
            ? []
            : [{ text: accountView.pendingLine, error: false }]),
          ...(accountNote === null ? [] : [accountNote]),
        ],
        onPick: (id) => {
          const name = accountView.options.find((o) => o.id === id)?.name ?? "";
          setAccountNote(null);
          setModelNote(null);
          void moveAccount
            .mutateAsync({ id: chat.id, accountId: id })
            .then((result) => {
              setAccountNote(accountResultNote(result, name, true));
            });
        },
      };

  return (
    <SessionChat
      sessionId={sessionId}
      account={account}
      load={
        transcript.data !== undefined
          ? "success"
          : transcript.isError
            ? "error"
            : "pending"
      }
      found={(newest?.found ?? false) || first.pending}
      events={events}
      hasOlder={hasOlder}
      loadingOlder={transcript.isFetchingNextPage}
      formatNote={newest === undefined ? null : formatNotice(newest.format)}
      status={chatStatus(card)}
      composer={composer}
      sendPending={send.isPending}
      sendFeedback={feedback}
      onLoadOlder={() => {
        void transcript.fetchNextPage({ cancelRefetch: false });
      }}
      onRetry={() => {
        void transcript.refetch();
      }}
      onSend={async (text, attachments) => {
        setFeedback(null);
        const result = await send.mutateAsync({
          cardId: owner,
          text,
          attachments,
        });
        void refreshStream(owner);
        void refreshModel(owner);
        void refreshChat(chat.id);
        if (!result.ok) {
          setFeedback({ text: chatSendFailureCopy(result), error: true });
          return false;
        }
        if (result.result === "unconfirmed") {
          setFeedback({ text: UNCONFIRMED_NOTE, error: false });
        }
        return true;
      }}
      stream={stream}
      model={model}
      localAnswers={answers}
      working={running}
      live
      preset={preset}
      empty={CHAT_EMPTY}
    />
  );
}
