import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type { SessionModelChoice } from "../../shared/session-model.js";
import {
  hasLiveSession,
  type StreamAnswer,
} from "../../shared/stream-session.js";
import type { Card } from "../../shared/types.js";
import { streamPollEnabled } from "../../shared/stream-chat.js";
import {
  getSessionModel,
  getStreamStatus,
  postSessionModel,
  postMoveToChat,
  postStreamAnswer,
  postStreamInterrupt,
  postStreamRelease,
  setStreamTerminal,
} from "./stream-api.js";
import type { ChatOwner } from "./transcript-api.js";
import { chatOwnerKey, useDocumentVisible } from "./transcript-queries.js";

const SEND_STATUS_TIMEOUT_MS = 5_000;
export const STREAM_POLL_MS = 1_500;
export const MODEL_STALE_MS = 30_000;

export const streamKeys = {
  card: (owner: ChatOwner) => [...chatOwnerKey(owner), "stream"] as const,
  status: (owner: ChatOwner, sessionId: string) =>
    [...chatOwnerKey(owner), "stream", sessionId] as const,
};

export const modelKeys = {
  card: (owner: ChatOwner) => [...chatOwnerKey(owner), "model"] as const,
  session: (owner: ChatOwner, sessionId: string, accountId?: string) =>
    [
      ...chatOwnerKey(owner),
      "model",
      sessionId,
      ...(accountId === undefined ? [] : [accountId]),
    ] as const,
};

/**
 * Build the query options for a card session's stream status.
 *
 * @remarks The key carries the session, so a session switch never shows another session's requests.
 */
export function streamStatusQueryOptions(owner: ChatOwner, sessionId: string) {
  return queryOptions({
    queryKey: streamKeys.status(owner, sessionId),
    queryFn: () => getStreamStatus(owner, sessionId),
    refetchInterval: STREAM_POLL_MS,
    staleTime: 0,
  });
}

export function useStreamStatusQuery(
  card: Pick<Card, "id"> & Parameters<typeof streamPollEnabled>[0],
  shown: boolean,
  owner: ChatOwner = card.id,
) {
  const visible = useDocumentVisible();
  return useQuery({
    ...streamStatusQueryOptions(owner, card.activeSessionId ?? ""),
    enabled:
      card.activeSessionId != null && streamPollEnabled(card, shown, visible),
  });
}

export function useRefreshStreamStatus() {
  const queryClient = useQueryClient();
  return (owner: ChatOwner) =>
    queryClient.invalidateQueries({ queryKey: streamKeys.card(owner) });
}

/** An inactive chat can reopen with accepted text before its next poll. */
export function useClearUnsentAfterSend() {
  const client = useQueryClient();
  return async (owner: ChatOwner, sessionId: string) => {
    const { queryKey } = streamStatusQueryOptions(owner, sessionId);
    const filters = { queryKey, exact: true };
    await client.cancelQueries(filters);
    client.setQueryData(
      queryKey,
      (status) => status && { ...status, unsent: null },
    );
    if (typeof owner === "string") return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
      void client.cancelQueries(filters, { revert: false });
    }, SEND_STATUS_TIMEOUT_MS);
    try {
      await client.fetchQuery({
        queryKey,
        staleTime: 0,
        retry: false,
        queryFn: () =>
          getStreamStatus(owner, sessionId, { signal: controller.signal }),
      });
    } catch {
      client.getQueryCache().find(filters)?.invalidate();
    } finally {
      clearTimeout(timer);
    }
  };
}

export function useStreamAnswerMutation() {
  const invalidate = useRefreshStreamStatus();
  return useMutation({
    mutationFn: (vars: {
      cardId: ChatOwner;
      requestId: string;
      sessionId: string | undefined;
      answer: StreamAnswer;
    }) =>
      postStreamAnswer(
        vars.cardId,
        vars.requestId,
        vars.answer,
        vars.sessionId,
      ),
    onSettled: (_data, _error, vars) => invalidate(vars.cardId),
  });
}

/**
 * Give one held question back to the terminal. A refusal resolves as typed data.
 *
 * @remarks It settles after the status is read again, so the chat holds no released question once the Terminal tab
 * stops the poll.
 */
export function useStreamReleaseMutation() {
  const invalidate = useRefreshStreamStatus();
  return useMutation({
    mutationFn: (vars: { cardId: ChatOwner; requestId: string }) =>
      postStreamRelease(vars.cardId, vars.requestId),
    onSettled: (_data, _error, vars) => invalidate(vars.cardId),
  });
}

export function useStreamInterruptMutation() {
  const invalidate = useRefreshStreamStatus();
  return useMutation({
    networkMode: "always",
    mutationFn: (vars: {
      cardId: ChatOwner;
      sessionId: string | undefined;
      holdId?: string;
      runId?: string;
    }) =>
      postStreamInterrupt(vars.cardId, vars.sessionId, vars.holdId, vars.runId),
    onSettled: (data, _error, vars) => {
      if (data?.ok && !data.stopped) return;
      if (!data?.ok) {
        void invalidate(vars.cardId);
        return;
      }
      return invalidate(vars.cardId);
    },
  });
}

export function useStreamTerminalMutation() {
  const invalidate = useRefreshStreamStatus();
  return useMutation({
    mutationFn: ({ cardId, open }: { cardId: string; open: boolean }) =>
      setStreamTerminal(cardId, open),
    onSettled: (_data, _error, vars) => invalidate(vars.cardId),
  });
}

/**
 * Build the query options for the model state of a card session.
 *
 * @remarks The key carries the session and its account, so a session switch never shows another session's
 * model and a move, also one queued to the turn end, reads the new account's model state. It polls only
 * while the server reports a busy session, so the control unlocks when the turn ends.
 */
export function sessionModelQueryOptions(
  owner: ChatOwner,
  sessionId: string,
  accountId?: string,
) {
  return queryOptions({
    queryKey: modelKeys.session(owner, sessionId, accountId),
    queryFn: () => getSessionModel(owner),
    staleTime: MODEL_STALE_MS,
    refetchInterval: (query) =>
      query.state.data?.busy === true ? STREAM_POLL_MS : false,
    retry: false,
  });
}

/**
 * Whether the model state of a chat owner's session can be read.
 *
 * @remarks A card route answers for a stopped session too, from the stored choice, so a model drop note reaches a
 * stopped card session. A review or chat owner still needs a live session.
 */
export function canReadSessionModel(
  card: Parameters<typeof hasLiveSession>[0],
  owner: ChatOwner,
): boolean {
  return (
    card.activeSessionId != null &&
    (typeof owner === "string" || hasLiveSession(card))
  );
}

export function useSessionModelQuery(
  card: Pick<
    Card,
    | "id"
    | "activeSessionId"
    | "tmuxSession"
    | "sessionRuntime"
    | "sessionLost"
    | "claudeAccountId"
  >,
  shown: boolean,
  owner: ChatOwner = card.id,
) {
  const visible = useDocumentVisible();
  return useQuery({
    ...sessionModelQueryOptions(
      owner,
      card.activeSessionId ?? "",
      card.claudeAccountId,
    ),
    enabled: shown && visible && canReadSessionModel(card, owner),
  });
}

export function useRefreshSessionModel() {
  const queryClient = useQueryClient();
  return (owner: ChatOwner) =>
    queryClient.invalidateQueries({ queryKey: modelKeys.card(owner) });
}

export function useSessionModelMutation() {
  const invalidate = useRefreshSessionModel();
  return useMutation({
    mutationFn: (vars: {
      cardId: ChatOwner;
      sessionId: string | undefined;
      choice: SessionModelChoice;
    }) => postSessionModel(vars.cardId, vars.choice, vars.sessionId),
    onSettled: (_data, _error, vars) => invalidate(vars.cardId),
  });
}

/** Move a live terminal session of a card to chat, now or when its running turn ends. */
export function useMoveToChatMutation() {
  const invalidate = useRefreshStreamStatus();
  return useMutation({
    mutationFn: ({ cardId, whenIdle }: { cardId: string; whenIdle: boolean }) =>
      postMoveToChat(cardId, whenIdle),
    onSettled: (_data, _error, vars) => invalidate(vars.cardId),
  });
}
