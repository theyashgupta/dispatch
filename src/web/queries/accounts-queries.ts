import { queryOptions, useQuery } from "@tanstack/react-query";
import { getAccounts } from "./accounts-api.js";
import { chatListKeys } from "./chat-list-queries.js";
import { PR_REVIEWS_KEY } from "./pr-review-keys.js";

export const accountsKeys = {
  all: ["accounts"] as const,
  list: ["accounts", "list"] as const,
  login: ["accounts", "login"] as const,
  start: ["accounts", "login", "start"] as const,
};

export const ACCOUNTS_REFETCH_MS = 60_000;

/**
 * Read the accounts, refetching every minute and whenever the tab regains focus.
 *
 * @remarks
 * The poll reads the local API, which serves the server's cached usage, so it costs nothing
 * against the usage budget. Focus always refetches and a new observer never does, so the page and
 * the chip read as often as the one legacy hook did, whatever the shared 30 s staleTime says.
 * A read that finds another active account marks the chats and the reviews stale, because the server
 * can switch on its own and an idle chat does not poll.
 */
export function accountsQueryOptions() {
  return queryOptions({
    queryKey: accountsKeys.list,
    queryFn: async ({ client }) => {
      const next = await getAccounts();
      const before = client.getQueryData<typeof next>(accountsKeys.list);
      if (before !== undefined && before.activeId !== next.activeId) {
        void client.invalidateQueries({ queryKey: chatListKeys.all });
        void client.invalidateQueries({ queryKey: PR_REVIEWS_KEY });
      }
      return next;
    },
    refetchInterval: ACCOUNTS_REFETCH_MS,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: "always",
    refetchOnMount: false,
  });
}

/** Read the accounts list with the shared polling options. */
export function useAccountsQuery() {
  return useQuery(accountsQueryOptions());
}
