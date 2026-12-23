import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type { CodexAccount } from "../../../../shared/types.js";
import { readCodex } from "./codex-api.js";

const queryKey = ["providers", "codex", "account"] as const;

export function codexQueryOptions() {
  return queryOptions({
    queryKey,
    queryFn: () => readCodex(false),
    staleTime: 60_000,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchInterval: false,
    retry: false,
  });
}

export function recheckOptions(client: QueryClient) {
  return {
    mutationFn: () => readCodex(true),
    onSuccess: async (account: CodexAccount) => {
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, account);
    },
  };
}

export function useCodexAccount() {
  const recheck = useMutation(recheckOptions(useQueryClient()));
  const query = useQuery({
    ...codexQueryOptions(),
    enabled: !recheck.isPending,
  });
  return {
    account: recheck.isPending ? undefined : query.data,
    onRecheck: () => recheck.mutate(),
  };
}
