import { useEffect, useRef, useState } from "react";
import { Lock } from "lucide-react";
import type { Column as ColumnId } from "../../../../shared/types.js";
import { COLUMN_ACCENT } from "@/components/badges/column-accent";
import { useCssVars } from "@/components/ui/hooks/use-css-vars";
import { cn } from "@/lib/utils";
import { columnLabelSentence } from "@/modules/board/domain/card-marks";

const AUTOMATIC_ONLY_COPY =
  "Agent Done is set automatically by a real agent completion signal. It is never a manual drop target";

interface ColumnHeaderProps {
  column: ColumnId;
  count: number;
  manualEntryBlocked: boolean;
}

export function ColumnHeader({
  column,
  count,
  manualEntryBlocked,
}: ColumnHeaderProps) {
  const accentVars = useCssVars({ "--column-accent": COLUMN_ACCENT[column] });
  const prevCountRef = useRef(count);
  const [countPulse, setCountPulse] = useState(0);
  useEffect(() => {
    if (prevCountRef.current !== count) {
      prevCountRef.current = count;
      setCountPulse((n) => n + 1);
    }
  }, [count]);

  return (
    <div className="sticky top-0 z-1 flex h-(--column-header-height) shrink-0 items-center gap-(--space-xs) bg-(--surface-column) text-sm font-medium text-muted-foreground select-none">
      <span
        ref={accentVars}
        className="shrink-0 border-b-2 border-(--column-accent) pb-0.5 whitespace-nowrap"
      >
        {columnLabelSentence(column)}
      </span>
      <span
        key={countPulse}
        className={cn(
          "font-mono text-mono font-normal",
          countPulse > 0 &&
            "animate-[count-pulse_var(--motion-count-change)_var(--easing-enter)]",
        )}
      >
        {count}
      </span>
      {manualEntryBlocked && (
        <span
          role="img"
          aria-label={AUTOMATIC_ONLY_COPY}
          title={AUTOMATIC_ONLY_COPY}
          className="inline-flex shrink-0"
        >
          <Lock className="size-3.5" aria-hidden="true" />
        </span>
      )}
    </div>
  );
}
