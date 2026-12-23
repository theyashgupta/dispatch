import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type { CodexAccount } from "../../../../shared/types.js";
import { readCodex } from "./codex-api.js";

export const codexKeys = {
  all: ["providers", "codex"] as const,
  account: ["providers", "codex", "account"] as const,
};

export function codexQueryOptions() {
  return queryOptions({
    queryKey: codexKeys.account,
    networkMode: "always",
    queryFn: () => readCodex(false),
    staleTime: (query) => (query.state.data?.state === "ready" ? 60_000 : 0),
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchInterval: false,
    retry: false,
  });
}

export function recheckOptions(client: QueryClient) {
  return {
    networkMode: "always" as const,
    mutationFn: () => readCodex(true),
    onSuccess: async (account: CodexAccount) => {
      await client.cancelQueries({ queryKey: codexKeys.account });
      client.setQueryData(codexKeys.account, account);
    },
  };
}

export function useCodexAccount() {
  const recheck = useMutation(recheckOptions(useQueryClient()));
  const query = useQuery(codexQueryOptions());
  return {
    account: recheck.isPending ? undefined : query.data,
    onRecheck: () => recheck.mutate(),
  };
}
