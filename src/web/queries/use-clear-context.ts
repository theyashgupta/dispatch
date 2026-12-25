import { useQueryClient } from "@tanstack/react-query";
import { showsQueue } from "../../shared/chat-queue.js";
import { queueMutation } from "./chat-queue-queries.js";
import { useState } from "react";
import { toast } from "sonner";
import type { ClearContext } from "../../shared/chat-commands.js";
import { composerState, sendFailureCopy } from "../../shared/composer-state.js";
import { isStreamCard } from "../../shared/stream-session.js";
import {
  useRefreshStreamStatus,
  useStreamStatusQuery,
} from "./stream-queries.js";
import type { ChatOwner } from "./transcript-api.js";
import { useSendInputMutation } from "./transcript-queries.js";

type ClearCard = Parameters<typeof composerState>[0] &
  Parameters<typeof useStreamStatusQuery>[0] & { state?: string };

const NO_CARD = { id: "" } as ClearCard;

/**
 * Whether a clear must ask first.
 *
 * @remarks An unloaded status is treated as running, because a clear sent into a live turn waits behind it and the
 * user should agree to that.
 */
export function clearNeedsConfirm(
  stream: boolean,
  turn: "running" | "idle" | undefined,
  state: string | undefined,
): boolean {
  return stream ? turn !== "idle" : state === "working";
}

/**
 * The "Clear context" action of one chat owner.
 *
 * @remarks A running turn asks one confirmation first, because the clear waits behind that turn. The
 * action is disabled with the composer reason whenever the composer takes no input, which covers an open
 * request.
 */
export function useClearContext({
  fallbackAgentLabel,
  owner,
  sessionId,
  cardOf,
  shown,
}: {
  fallbackAgentLabel?: string;
  owner: ChatOwner;
  sessionId?: string;
  cardOf: (turn: "running" | "idle" | undefined) => ClearCard | null;
  shown: boolean;
}): ClearContext {
  const first = cardOf(undefined);
  const poll = useStreamStatusQuery(
    first ?? NO_CARD,
    shown && first !== null,
    owner,
  );
  const status = poll.data;
  const agentLabel = status?.agentLabel ?? fallbackAgentLabel;
  const card = cardOf(status?.turn);
  const send = useSendInputMutation();
  const refreshStream = useRefreshStreamStatus();
  const [confirm, setConfirm] = useState<ClearContext["confirm"]>(null);
  const stream = card !== null && isStreamCard(card);
  const running =
    card !== null && clearNeedsConfirm(stream, status?.turn, card.state);
  const composer = card === null ? null : composerState(card, status);
  const target = sessionId ?? card?.activeSessionId;
  const client = useQueryClient();
  const ownerId =
    typeof owner === "string"
      ? owner
      : "chatId" in owner
        ? owner.chatId
        : owner.reviewId;
  const queue =
    stream && target && showsQueue(target)
      ? queueMutation(client, ownerId, agentLabel, target)
      : undefined;
  const run = () => {
    setConfirm(null);
    void send
      .mutateAsync({
        cardId: owner,
        sessionId: target,
        text: "/clear",
        ...(queue ? { id: crypto.randomUUID() } : {}),
      })
      .then(async (result) => {
        if (queue && (result.ok || result.status === 409))
          await queue.refresh(result);
        else if (!result.ok) toast.error(sendFailureCopy(result, agentLabel));
        if (stream) void refreshStream(owner);
      })
      .catch(() => {
        toast.error(sendFailureCopy({ status: 0, error: null, reason: null }));
      });
  };
  return {
    disabledReason:
      composer === null
        ? "No session"
        : composer.enabled
          ? null
          : composer.reason,
    pending: send.isPending,
    onRequest: () =>
      running
        ? setConfirm({ onConfirm: run, onClose: () => setConfirm(null) })
        : run(),
    confirm,
  };
}
