import { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import type { ActivityEvent } from "../../../../shared/types.js";
import { describeEvent } from "../../../../shared/event-copy.js";
import { formatAge } from "../../../../shared/format-age.js";
import { ActivityRow } from "@/components/ActivityRow";
import { cn } from "@/lib/utils";
import { PanelDisclosure } from "./PanelDisclosure";

interface CardTimelineProps {
  cardId: string;
  events: ActivityEvent[];
  backfill: ActivityEvent[];
  identifiers?: Record<string, string>;
}

function mergeById(a: ActivityEvent[], b: ActivityEvent[]): ActivityEvent[] {
  const byId = new Map<number, ActivityEvent>();
  for (const event of a) byId.set(event.id, event);
  for (const event of b) byId.set(event.id, event);
  return [...byId.values()].sort((x, y) => y.id - x.id);
}

export function CardTimeline({
  cardId,
  events,
  backfill,
  identifiers,
}: CardTimelineProps) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const rows = mergeById(
    events.filter((event) => event.cardId === cardId),
    backfill,
  );

  if (rows.length === 0) {
    return (
      <div className="flex h-7 items-center gap-1 text-sm text-muted-foreground">
        <ChevronRight className="size-4" aria-hidden="true" />
        <span className="font-medium">Activity</span>
        <span>none</span>
      </div>
    );
  }

  return (
    <PanelDisclosure
      label="Activity"
      count={rows.length}
      toggleLabel="Toggle activity"
    >
      <div className="flex flex-col">
        {rows.map((event, index) => (
          <div
            key={event.id}
            className={cn(
              "py-(--space-sm)",
              index < rows.length - 1 && "border-b border-border",
            )}
          >
            <ActivityRow
              type={event.type}
              cardId={event.cardId ?? undefined}
              description={describeEvent(event)}
              age={formatAge(event.ts, now)}
              identifiers={identifiers}
            />
          </div>
        ))}
      </div>
    </PanelDisclosure>
  );
}
