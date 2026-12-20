import { queryOptions, useQuery } from "@tanstack/react-query";
import type { BoardKey } from "../../shared/types.js";
import { fetchOrchestrationSummary } from "./orchestration-summary-api.js";

export function orchestrationKey(board: string) {
  return ["orchestration", board] as const;
}

export function orchestrationSummaryQueryOptions(board: BoardKey) {
  return queryOptions({
    queryKey: [...orchestrationKey(board), "summary"] as const,
    queryFn: () => fetchOrchestrationSummary(board),
  });
}

export function useOrchestrationSummaryQuery(board: BoardKey, enabled = true) {
  return useQuery({ ...orchestrationSummaryQueryOptions(board), enabled });
}
