import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type { StreamAnswer } from "../../../../shared/stream-session.js";
import type { Card } from "../../../../shared/types.js";
import { streamPollEnabled } from "@/modules/detail/domain/stream-chat";
import {
  getStreamStatus,
  postMoveToChat,
  postStreamAnswer,
  postStreamInterrupt,
  setStreamTerminal,
} from "./stream-api.js";
import { useDocumentVisible } from "./transcript-queries.js";

export const STREAM_POLL_MS = 1_500;

export const streamKeys = {
  card: (cardId: string) => ["detail", "card", cardId, "stream"] as const,
  status: (cardId: string, sessionId: string) =>
    ["detail", "card", cardId, "stream", sessionId] as const,
};

/**
 * Build the query options for a card session's stream status, polled while enabled.
 *
 * @remarks The key carries the session, so a session switch never shows another session's requests.
 */
export function streamStatusQueryOptions(cardId: string, sessionId: string) {
  return queryOptions({
    queryKey: streamKeys.status(cardId, sessionId),
    queryFn: () => getStreamStatus(cardId),
    refetchInterval: STREAM_POLL_MS,
    staleTime: 0,
  });
}

/** Poll the stream status of a live stream card while its chat is shown on a visible page. */
export function useStreamStatusQuery(
  card: Pick<
    Card,
    "id" | "activeSessionId" | "tmuxSession" | "sessionRuntime" | "sessionLost"
  >,
  shown: boolean,
) {
  const visible = useDocumentVisible();
  return useQuery({
    ...streamStatusQueryOptions(card.id, card.activeSessionId ?? ""),
    enabled:
      card.activeSessionId != null && streamPollEnabled(card, shown, visible),
  });
}

/** Refetch every cached stream status of the card after an action changed it. */
export function useRefreshStreamStatus() {
  const queryClient = useQueryClient();
  return (cardId: string) =>
    queryClient.invalidateQueries({ queryKey: streamKeys.card(cardId) });
}

/** Answer one open request; a refusal resolves as typed data. */
export function useStreamAnswerMutation() {
  const invalidate = useRefreshStreamStatus();
  return useMutation({
    mutationFn: (vars: {
      cardId: string;
      requestId: string;
      answer: StreamAnswer;
    }) => postStreamAnswer(vars.cardId, vars.requestId, vars.answer),
    onSettled: (_data, _error, vars) => invalidate(vars.cardId),
  });
}

/** Stop the running turn of a stream card. */
export function useStreamInterruptMutation() {
  const invalidate = useRefreshStreamStatus();
  return useMutation({
    mutationFn: ({ cardId }: { cardId: string }) => postStreamInterrupt(cardId),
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

/** Move a live terminal session of a card to chat, now or when its running turn ends. */
export function useMoveToChatMutation() {
  const invalidate = useRefreshStreamStatus();
  return useMutation({
    mutationFn: ({ cardId, whenIdle }: { cardId: string; whenIdle: boolean }) =>
      postMoveToChat(cardId, whenIdle),
    onSettled: (_data, _error, vars) => invalidate(vars.cardId),
  });
}
