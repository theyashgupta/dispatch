import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { getCodexStatus } from "./codex-api.js";

export const codexKeys = {
  all: ["codex"] as const,
  status: ["codex", "status"] as const,
};

/** Build the query options for the cached Codex CLI status. */
export function codexStatusQueryOptions() {
  return queryOptions({
    queryKey: codexKeys.status,
    queryFn: () => getCodexStatus(false),
    staleTime: 60_000,
  });
}

/**
 * Build the mutation options that force a fresh Codex check.
 *
 * @remarks
 * The fresh status replaces the cached one directly, so no second read follows.
 */
export function recheckCodexMutationOptions(queryClient: QueryClient) {
  return {
    mutationFn: () => getCodexStatus(true),
    onSuccess: (status: Awaited<ReturnType<typeof getCodexStatus>>) => {
      queryClient.setQueryData(codexKeys.status, status);
    },
  };
}

export function useCodexStatus() {
  return useQuery(codexStatusQueryOptions());
}

export function useRecheckCodex() {
  const queryClient = useQueryClient();
  return useMutation(recheckCodexMutationOptions(queryClient));
}
