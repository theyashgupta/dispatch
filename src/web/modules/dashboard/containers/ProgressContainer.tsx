import { useMemo } from "react";
import { useSystemMemoryQuery } from "@/queries/system-memory-queries";
import { ProgressSection } from "@/modules/dashboard/components/ProgressSection";
import { progressRows } from "@/modules/dashboard/domain/progress-rows";
import {
  memoryLine,
  pausedLoopCount,
} from "@/modules/dashboard/domain/memory-line";
import { sectionState } from "@/modules/dashboard/domain/section-state";
import { retryFailed, useDashboardData } from "./use-dashboard-data";

export function ProgressContainer() {
  const { snapshot, now } = useDashboardData();
  const cards = snapshot.data?.cards;
  const rows = useMemo(
    () => (cards === undefined ? [] : progressRows(cards, new Date(now))),
    [cards, now],
  );
  const reading = useSystemMemoryQuery();
  const memory = memoryLine(reading.data, pausedLoopCount(cards ?? []));
  return (
    <ProgressSection
      state={sectionState([snapshot])}
      rows={rows}
      memory={memory}
      onRetry={() => retryFailed([snapshot])}
    />
  );
}
