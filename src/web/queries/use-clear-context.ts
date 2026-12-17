import { useState } from "react";
import type { ClearContext } from "../../shared/chat-commands.js";
import { composerState } from "../../shared/composer-state.js";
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
 * The "Clear context" action of one chat owner: it sends `/clear` through the normal send.
 *
 * @remarks A running turn asks one confirmation first, because the clear waits behind that turn. The
 * action is disabled with the composer reason whenever the composer takes no input, which covers an
 * open request.
 */
export function useClearContext({
  owner,
  cardOf,
  shown,
}: {
  owner: ChatOwner;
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
  const card = cardOf(status?.turn);
  const send = useSendInputMutation();
  const refreshStream = useRefreshStreamStatus();
  const [asking, setAsking] = useState(false);
  const stream = card !== null && isStreamCard(card);
  const running =
    card !== null &&
    (stream ? status?.turn === "running" : card.state === "working");
  const composer = card === null ? null : composerState(card, status);
  const run = () => {
    setAsking(false);
    void send.mutateAsync({ cardId: owner, text: "/clear" }).then(() => {
      if (stream) void refreshStream(owner);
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
    onRequest: () => (running ? setAsking(true) : run()),
    confirm: asking
      ? { onConfirm: run, onClose: () => setAsking(false) }
      : null,
  };
}
