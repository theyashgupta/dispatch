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
 * Read the update status, re-reading it on every mount.
 *
 * @remarks
 * Settings checks again each time it opens, so a cached read from an earlier visit never stands in
 * for the server's answer.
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

/** Run the update: resolves the legacy `UpdateRunResult` and rejects only on a non-2xx. */
export function useRunUpdateMutation() {
  return useMutation(runUpdateMutationOptions);
}

/** Subscribe the shell to changes from either HTTP or the board stream. */
export function useStaleVersion() {
  return useSyncExternalStore(subscribeVersion, staleVersion, staleVersion);
}

/** Recheck service availability each time settings opens. */
export function updateSettingsQueryOptions() {
  return queryOptions({
    queryKey: updateKeys.settings,
    queryFn: getUpdateSettings,
    refetchOnMount: "always",
  });
}

/** Share the update preference between settings and the banner. */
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

/** Publish a saved preference to both the banner and the settings panel. */
export function useSaveUpdateSettings() {
  return useMutation(saveUpdateSettingsOptions(useQueryClient()));
}
