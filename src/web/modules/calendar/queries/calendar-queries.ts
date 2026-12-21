import { queryOptions, useMutation, useQuery } from "@tanstack/react-query";
import type { BoardKey } from "../../../../shared/types.js";
import { calendarStatusQueryOptions } from "@/queries/calendar-status-queries";
import { createLocalTicket } from "@/queries/cards-api";

export const CALENDAR_POLL_MS = 30_000;

/**
 * Build the status query options the Calendar page polls every 30 seconds.
 *
 * @remarks The shared status query does not poll, because the Settings card reads it too.
 */
export function calendarPollQueryOptions() {
  return queryOptions({
    ...calendarStatusQueryOptions(),
    refetchInterval: CALENDAR_POLL_MS,
    refetchIntervalInBackground: true,
    refetchOnMount: "always",
  });
}

export function useCalendarPollQuery() {
  return useQuery(calendarPollQueryOptions());
}

export function prepareTicketMutationOptions(board: BoardKey) {
  return {
    mutationFn: (vars: { title: string; description: string }) =>
      createLocalTicket(board, vars.title, vars.description),
  };
}

/**
 * Run the prepare ticket mutation and hand the result to `onResult`.
 *
 * @remarks The callback sits in the hook options, not in a `mutate` call, so it still runs when the user leaves the page before the request settles.
 */
export function usePrepareTicketMutation(
  board: BoardKey,
  onResult: (result: Awaited<ReturnType<typeof createLocalTicket>>) => void,
) {
  return useMutation({
    ...prepareTicketMutationOptions(board),
    onSuccess: onResult,
  });
}
