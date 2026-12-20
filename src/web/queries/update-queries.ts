import { useSyncExternalStore } from "react";
import { staleVersion, subscribeVersion } from "@/lib/http";
import {
  queryOptions,
  type QueryClient,
  useQueryClient,
  useMutation,
  useQuery,
} from "@tanstack/react-query";
import {
  getUpdateSettings,
  saveUpdateSettings,
  getUpdateStatus,
  runUpdate,
} from "./update-api.js";

export const updateKeys = {
  all: ["update"] as const,
  settings: ["update", "settings"] as const,
  status: ["update", "status"] as const,
};

export function updateStatusQueryOptions() {
  return queryOptions({
    queryKey: updateKeys.status,
    queryFn: getUpdateStatus,
  });
}

/**
 * Read the update status.
 *
 * @remarks Settings checks again each time it opens, so a cached read from an earlier visit never stands
 * in for the server's answer.
 */
export function useUpdateStatusQuery(watchIdle = false) {
  return useQuery({
    ...updateStatusQueryOptions(),
    refetchOnMount: "always",
    refetchInterval: watchIdle ? 5 * 60_000 : false,
  });
}

export const runUpdateMutationOptions = {
  mutationFn: runUpdate,
};

export function useRunUpdateMutation() {
  return useMutation(runUpdateMutationOptions);
}

export function useStaleVersion() {
  return useSyncExternalStore(subscribeVersion, staleVersion, staleVersion);
}

export function updateSettingsQueryOptions() {
  return queryOptions({
    queryKey: updateKeys.settings,
    queryFn: getUpdateSettings,
    refetchOnMount: "always",
  });
}

export function useUpdateSettingsQuery() {
  return useQuery(updateSettingsQueryOptions());
}

/** Stop older reads from replacing the confirmed preference. */
export function saveUpdateSettingsOptions(client: QueryClient) {
  return {
    mutationFn: saveUpdateSettings,
    onSuccess: async (
      result: Awaited<ReturnType<typeof saveUpdateSettings>>,
    ) => {
      if (!result.ok) return;
      await client.cancelQueries({ queryKey: updateKeys.settings });
      client.setQueryData(updateKeys.settings, result.data);
    },
  };
}

export function useSaveUpdateSettings() {
  return useMutation(saveUpdateSettingsOptions(useQueryClient()));
}
