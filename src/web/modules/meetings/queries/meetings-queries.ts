import { queryOptions, useMutation, useQuery } from "@tanstack/react-query";
import type { BoardKey, Card } from "../../../../shared/types.js";
import { moveCard } from "@/queries/cards-api";
import { promoteItem } from "@/queries/item-actions-api";
import type { MeetingDraft } from "@/modules/meetings/domain/draft-rows";
import {
  createMeetingItems,
  draftMeetingItems,
  getMeetingTranscript,
} from "./meetings-api.js";

export const meetingsKeys = {
  all: ["meetings"] as const,
  transcript: (meetingId: string) =>
    ["meetings", "transcript", meetingId] as const,
};

export function meetingTranscriptQueryOptions(meetingId: string) {
  return queryOptions({
    queryKey: meetingsKeys.transcript(meetingId),
    queryFn: () => getMeetingTranscript(meetingId),
    staleTime: 0,
  });
}

/** The transcript never loads on mount, so showing a meeting costs no request until the user asks. */
export function useLoadMeetingTranscript(meetingId: string, enabled: boolean) {
  return useQuery({ ...meetingTranscriptQueryOptions(meetingId), enabled });
}

export const draftMeetingMutationOptions = {
  mutationFn: (vars: {
    meeting: string;
    notes: string;
    me: string;
    signal: AbortSignal;
  }) => draftMeetingItems(vars.meeting, vars.notes, vars.me, vars.signal),
};

export const createMeetingMutationOptions = {
  mutationFn: (vars: {
    meeting: string;
    drafts: readonly MeetingDraft[];
    notes: string;
  }) => createMeetingItems(vars.meeting, vars.drafts, vars.notes),
};

export function runAgentMutationOptions(board: BoardKey) {
  return {
    mutationFn: async (vars: {
      itemId: string;
    }): Promise<{ card: Card; moved: boolean }> => {
      const { card } = await promoteItem(board, vars.itemId);
      try {
        await moveCard(card.id, "todo");
      } catch {
        return { card, moved: false };
      }
      return { card, moved: true };
    },
  };
}

export function useDraftMeetingItemsMutation() {
  return useMutation(draftMeetingMutationOptions);
}

/** A refused create resolves a failure result, so the callback sits in `onSuccess` and also runs when the user closes the dialog before the request settles. */
export function useCreateMeetingItemsMutation(
  onResult: (result: Awaited<ReturnType<typeof createMeetingItems>>) => void,
) {
  return useMutation({ ...createMeetingMutationOptions, onSuccess: onResult });
}

/** A failed move still resolves, with `moved` false, because the card exists and the caller names it. */
export function useRunMeetingAgentMutation(board: BoardKey) {
  return useMutation(runAgentMutationOptions(board));
}
