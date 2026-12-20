import { useState } from "react";
import {
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import {
  MOVE_FAILED_NOTE,
  moveNote,
  type SessionNote,
} from "../../shared/session-account-view.js";
import {
  moveSessionAccount,
  moveInTerminal,
  type TerminalMoveVars,
} from "./session-account-api.js";
import { useSingleFlight } from "./single-flight.js";

const ACCOUNTS_KEY = ["accounts"] as const;

interface MoveSessionAccountVars {
  cardId: string;
  accountId: string;
  sessionId?: string;
  pin?: boolean;
}

const RECORDED_NOTE: SessionNote = {
  tone: "info",
  text: "Saved for the next Resume",
};

/**
 * Build the mutation options that move a session onto an account.
 *
 * @remarks
 * The accounts list carries each session's account and turn, so it is marked stale after the call
 * settles, whether it was accepted or refused. A refusal resolves `{ ok: false, error, message }`.
 */
export function moveSessionAccountMutationOptions(queryClient: QueryClient) {
  return {
    mutationFn: (vars: MoveSessionAccountVars) =>
      moveSessionAccount(vars.cardId, vars.accountId, vars.sessionId, vars.pin),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ACCOUNTS_KEY }),
  };
}

/** Move a session onto an account. */
export function useMoveSessionAccountMutation() {
  const queryClient = useQueryClient();
  return useMutation(moveSessionAccountMutationOptions(queryClient));
}

/**
 * Move sessions onto accounts one at a time and keep each session's result note.
 *
 * @remarks
 * Notes are keyed by session, so a result never lands on another card or session. A move started
 * while another is in flight is dropped and leaves `pending` on the first one.
 */
export function useSessionAccountMove() {
  const mutation = useMoveSessionAccountMutation();
  const moveOnce = useSingleFlight(mutation.mutate);
  const [notes, setNotes] = useState<Record<string, SessionNote>>({});
  const [pending, setPending] = useState<{
    key: string;
    kind: "restart" | "continue";
  } | null>(null);

  const move = (
    key: string,
    kind: "restart" | "continue",
    vars: MoveSessionAccountVars,
    movedText: string,
  ) => {
    setPending((current) => current ?? { key, kind });
    const note = (next: SessionNote) =>
      setNotes((prev) => ({ ...prev, [key]: next }));
    moveOnce(vars, {
      onSuccess: (result) =>
        note(
          result.ok && result.outcome === "recorded"
            ? RECORDED_NOTE
            : moveNote(result, movedText),
        ),
      onError: () => note(MOVE_FAILED_NOTE),
      onSettled: () => setPending(null),
    });
  };

  return { notes, pending, move };
}

export function terminalMoveMutationOptions(queryClient: QueryClient) {
  return {
    mutationFn: moveInTerminal,
    onSettled: () => queryClient.invalidateQueries({ queryKey: ACCOUNTS_KEY }),
  };
}

/** Changing the selection detaches the old mutation so its reply cannot open a sibling's terminal. */
export function useTerminalMove(
  target: TerminalMoveVars | null,
  openTerminal: () => void,
) {
  const client = useQueryClient();
  const mutation = useMutation({
    ...terminalMoveMutationOptions(client),
    mutationKey: ["terminal-move", target],
  });
  return {
    pending: mutation.isPending,
    error: mutation.isError
      ? MOVE_FAILED_NOTE.text
      : mutation.data?.ok === false
        ? mutation.data.message
        : null,
    start: () => {
      if (!target || mutation.isPending) return;
      mutation.mutate(target, {
        onSuccess: (result) => {
          if (result.ok) openTerminal();
        },
      });
    },
  };
}
