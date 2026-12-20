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
 * Build the query options for a card session's stream status, polled while enabled.
 *
 * @remarks The key carries the session, so a session switch never shows another session's requests.
 */
export function streamStatusQueryOptions(owner: ChatOwner, sessionId: string) {
  return queryOptions({
    queryKey: streamKeys.status(owner, sessionId),
    queryFn: () => getStreamStatus(owner),
    refetchInterval: STREAM_POLL_MS,
    staleTime: 0,
  });
}

/** Poll the stream status of a live stream card or an asking terminal card while its chat is shown on a visible page. */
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

/** Refetch every cached stream status of the card after an action changed it. */
export function useRefreshStreamStatus() {
  const queryClient = useQueryClient();
  return (owner: ChatOwner) =>
    queryClient.invalidateQueries({ queryKey: streamKeys.card(owner) });
}

/** Answer one open request; a refusal resolves as typed data. */
export function useStreamAnswerMutation() {
  const invalidate = useRefreshStreamStatus();
  return useMutation({
    mutationFn: (vars: {
      cardId: ChatOwner;
      requestId: string;
      answer: StreamAnswer;
    }) => postStreamAnswer(vars.cardId, vars.requestId, vars.answer),
    onSettled: (_data, _error, vars) => invalidate(vars.cardId),
  });
}

/**
 * Give one held question back to the terminal; a refusal resolves as typed data.
 *
 * @remarks It settles after the status is read again, so the chat holds no released question once the
 * Terminal tab stops the poll.
 */
export function useStreamReleaseMutation() {
  const invalidate = useRefreshStreamStatus();
  return useMutation({
    mutationFn: (vars: { cardId: ChatOwner; requestId: string }) =>
      postStreamRelease(vars.cardId, vars.requestId),
    onSettled: (_data, _error, vars) => invalidate(vars.cardId),
  });
}

/** Stop the running turn of a stream card. */
export function useStreamInterruptMutation() {
  const invalidate = useRefreshStreamStatus();
  return useMutation({
    mutationFn: ({ cardId }: { cardId: ChatOwner }) =>
      postStreamInterrupt(cardId),
    onSettled: (_data, _error, vars) => invalidate(vars.cardId),
  });
}

/** Open the terminal of a stream card, or close it and return to chat. */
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
 * @remarks The key carries the session and its account, so a session switch never shows another
 * session's model and a move, also one queued to the turn end, reads the new account's model state.
 * It polls only while the server reports a busy session, so the control unlocks when the turn ends.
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
 * @remarks A card route answers for a stopped session too, from the stored choice, so a model drop
 * note reaches a stopped card session. A review or chat owner still needs a live session.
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

/** Read the model state of a chat owner's session while its chat is shown on a visible page. */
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

/** Refetch every cached model state of the card. */
export function useRefreshSessionModel() {
  const queryClient = useQueryClient();
  return (owner: ChatOwner) =>
    queryClient.invalidateQueries({ queryKey: modelKeys.card(owner) });
}

/** Choose the model or effort of a card session's next turn; a refusal resolves as typed data. */
export function useSessionModelMutation() {
  const invalidate = useRefreshSessionModel();
  return useMutation({
    mutationFn: (vars: { cardId: ChatOwner; choice: SessionModelChoice }) =>
      postSessionModel(vars.cardId, vars.choice),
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
