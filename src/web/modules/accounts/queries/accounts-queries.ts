import {
  queryOptions,
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type {
  ApplyChoice,
  ClaudeAccountsSettings,
  ClaudeLoginView,
} from "../../../../shared/types.js";
import {
  cancelLogin,
  getAccountIdentities,
  getLoginState,
  refreshAccountUsage,
  removeAccount,
  setAccountLabel,
  setActiveAccount,
  setChainOrder,
  setChainSettings,
  setSessionPin,
  startLogin,
  submitLoginCode,
  switchNow,
} from "./accounts-api.js";
import { accountsKeys } from "@/queries/accounts-queries";
import { chatListKeys } from "@/queries/chat-list-queries";
import { PR_REVIEWS_KEY } from "@/queries/pr-review-keys";

export const LOGIN_POLL_MS = 1_000;

function loginPollInterval(view: ClaudeLoginView | undefined): number | false {
  return view?.state === "done" || view?.state === "error"
    ? false
    : LOGIN_POLL_MS;
}

/** Read the login state. See docs/adr/login-lifetime.md. */
export function loginStateQueryOptions() {
  return queryOptions({
    queryKey: accountsKeys.login,
    queryFn: getLoginState,
    refetchInterval: (query) => loginPollInterval(query.state.data),
    refetchIntervalInBackground: true,
    gcTime: 0,
  });
}

/** Read the login state once `enabled` is set. See docs/adr/login-lifetime.md. */
export function useLoginStateQuery(enabled: boolean) {
  return useQuery({ ...loginStateQueryOptions(), enabled });
}

const identitiesKey = [...accountsKeys.all, "identities"] as const;

export function accountIdentitiesQueryOptions() {
  return queryOptions({
    queryKey: identitiesKey,
    queryFn: getAccountIdentities,
  });
}

export function useAccountIdentitiesQuery() {
  return useQuery(accountIdentitiesQueryOptions());
}

/**
 * Build the mutation options that set or clear an account label.
 *
 * @remarks The list is read again after an accepted label, because the server rebuilds every display name when one label changes.
 */
export function setAccountLabelMutationOptions(queryClient: QueryClient) {
  return {
    mutationFn: (vars: { id: string; label: string | null }) =>
      setAccountLabel(vars.id, vars.label),
    onSuccess: (result: { ok: boolean }) =>
      result.ok ? invalidateAccounts(queryClient) : undefined,
  };
}

export function useSetAccountLabelMutation() {
  const queryClient = useQueryClient();
  return useMutation(setAccountLabelMutationOptions(queryClient));
}

function invalidateAccounts(queryClient: QueryClient) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: accountsKeys.list }),
    queryClient.invalidateQueries({ queryKey: identitiesKey }),
  ]);
}

/**
 * Mark everything that shows the active account stale (the accounts, the chats and the reviews).
 *
 * @remarks A chat or a review with no picked account runs on the active account, and its read does not poll while it is idle.
 */
function invalidateActiveAccount(queryClient: QueryClient) {
  return Promise.all([
    invalidateAccounts(queryClient),
    queryClient.invalidateQueries({ queryKey: chatListKeys.all }),
    queryClient.invalidateQueries({ queryKey: PR_REVIEWS_KEY }),
  ]);
}

function invalidateLogin(queryClient: QueryClient) {
  return queryClient.invalidateQueries({ queryKey: accountsKeys.login });
}

export function setActiveAccountMutationOptions(queryClient: QueryClient) {
  return {
    mutationFn: (vars: { id: string; applyToRunning: ApplyChoice }) =>
      setActiveAccount(vars.id, vars.applyToRunning),
    onSuccess: () => invalidateActiveAccount(queryClient),
  };
}

export function useSetActiveAccountMutation() {
  const queryClient = useQueryClient();
  return useMutation(setActiveAccountMutationOptions(queryClient));
}

/**
 * Build the mutation options that fetch an account's usage now.
 *
 * @remarks The list is marked stale after the call whether it was accepted or refused, so a rate-limit
 * refusal still shows the latest snapshot. A refusal resolves `{ ok: false, error }`.
 */
export function refreshAccountUsageMutationOptions(queryClient: QueryClient) {
  return {
    mutationFn: (id: string) => refreshAccountUsage(id),
    onSuccess: () => invalidateAccounts(queryClient),
  };
}

export function useRefreshAccountUsageMutation() {
  const queryClient = useQueryClient();
  return useMutation(refreshAccountUsageMutationOptions(queryClient));
}

/** Build the mutation options that start a Claude login. See docs/adr/login-lifetime.md. */
export function startLoginMutationOptions(queryClient: QueryClient) {
  return {
    mutationKey: accountsKeys.start,
    mutationFn: (target?: { accountId?: string; managedDefault?: true }) =>
      startLogin(target),
    onSuccess: (result: Awaited<ReturnType<typeof startLogin>>) => {
      if (result.ok) return invalidateLogin(queryClient);
    },
  };
}

/**
 * Count the login starts still waiting for an answer, every call included.
 *
 * @remarks A component can fire a second start before the first answers (React runs effects twice in
 * development). A per-call callback reports only the latest, so the count comes from the cache.
 */
export function usePendingLoginStarts() {
  return useIsMutating({ mutationKey: accountsKeys.start });
}

export function useStartLoginMutation() {
  const queryClient = useQueryClient();
  return useMutation(startLoginMutationOptions(queryClient));
}

export function submitLoginCodeMutationOptions(queryClient: QueryClient) {
  return {
    mutationFn: (code: string) => submitLoginCode(code),
    gcTime: 0,
    onSuccess: (result: Awaited<ReturnType<typeof submitLoginCode>>) => {
      if (result.ok) return invalidateLogin(queryClient);
    },
  };
}

export function useSubmitLoginCodeMutation() {
  const queryClient = useQueryClient();
  return useMutation(submitLoginCodeMutationOptions(queryClient));
}

/** Build the mutation options that cancel or clear a login. See docs/adr/login-lifetime.md. */
export function cancelLoginMutationOptions(queryClient: QueryClient) {
  return {
    mutationFn: () => cancelLogin(),
    onSuccess: () => invalidateLogin(queryClient),
  };
}

export function useCancelLoginMutation() {
  const queryClient = useQueryClient();
  return useMutation(cancelLoginMutationOptions(queryClient));
}

export function removeAccountMutationOptions(queryClient: QueryClient) {
  return {
    mutationFn: (id: string) => removeAccount(id),
    onSuccess: (result: Awaited<ReturnType<typeof removeAccount>>) => {
      if (result.ok) return invalidateActiveAccount(queryClient);
    },
  };
}

export function useRemoveAccountMutation() {
  const queryClient = useQueryClient();
  return useMutation(removeAccountMutationOptions(queryClient));
}

/**
 * Build the mutation options that save the chain order.
 *
 * @remarks The list is marked stale after the call whether it was accepted or refused, so a refusal over a
 * changed account list shows the current order. A refusal resolves `{ ok: false, error }`.
 */
export function setChainOrderMutationOptions(queryClient: QueryClient) {
  return {
    mutationFn: (order: string[]) => setChainOrder(order),
    onSuccess: () => invalidateAccounts(queryClient),
  };
}

export function useSetChainOrderMutation() {
  const queryClient = useQueryClient();
  return useMutation(setChainOrderMutationOptions(queryClient));
}

export function setChainSettingsMutationOptions(queryClient: QueryClient) {
  return {
    mutationFn: (patch: Partial<ClaudeAccountsSettings>) =>
      setChainSettings(patch),
    onSuccess: (result: Awaited<ReturnType<typeof setChainSettings>>) => {
      if (result.ok) return invalidateAccounts(queryClient);
    },
  };
}

export function useSetChainSettingsMutation() {
  const queryClient = useQueryClient();
  return useMutation(setChainSettingsMutationOptions(queryClient));
}

export function switchNowMutationOptions(queryClient: QueryClient) {
  return {
    mutationFn: () => switchNow(),
    onSuccess: () => invalidateActiveAccount(queryClient),
  };
}

export function useSwitchNowMutation() {
  const queryClient = useQueryClient();
  return useMutation(switchNowMutationOptions(queryClient));
}

/**
 * Build the mutation options that pin a session to its account or release it.
 *
 * @remarks The list carries each session's pin, so it is marked stale after the call whether it was
 * accepted or refused. A refusal resolves `{ ok: false, error }`.
 */
export function setSessionPinMutationOptions(queryClient: QueryClient) {
  return {
    mutationFn: (vars: {
      cardId: string;
      sessionId: string;
      pinned: boolean;
    }) => setSessionPin(vars.cardId, vars.sessionId, vars.pinned),
    onSuccess: () => invalidateAccounts(queryClient),
  };
}

export function useSetSessionPinMutation() {
  const queryClient = useQueryClient();
  return useMutation(setSessionPinMutationOptions(queryClient));
}
