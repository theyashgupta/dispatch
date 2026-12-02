import type { SectionState } from "@/modules/dashboard/domain/section-state";
import type { LeftItem } from "@/modules/dashboard/domain/ticket-tiles";
import { DashboardSection } from "./DashboardSection";

interface LeftStripSectionProps {
  state: SectionState;
  items: LeftItem[];
  onRetry: () => void;
}

export function LeftStripSection({
  state,
  items,
  onRetry,
}: LeftStripSectionProps) {
  return (
    <DashboardSection
      title="Left on this board"
      count={null}
      state={state}
      onRetry={onRetry}
    >
      <div className="flex items-baseline gap-(--space-sm)">
        <span className="text-(length:--font-page-title) leading-(--line-display) font-semibold text-foreground tabular-nums">
          {items.length}
        </span>
        <p className="m-0 text-sm text-muted-foreground">
          {items.length === 0 ? "Nothing open." : "open"}
        </p>
      </div>
    </DashboardSection>
  );
}
