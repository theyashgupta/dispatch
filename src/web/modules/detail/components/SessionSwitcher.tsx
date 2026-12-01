import { useState } from "react";
import type { Card as CardModel } from "../../../../shared/types.js";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

interface SessionSwitcherProps {
  card: CardModel;
  onSwitch: (cardId: string, sessionId: string) => void;
}

export function SessionSwitcher({ card, onSwitch }: SessionSwitcherProps) {
  const [optimisticId, setOptimisticId] = useState<string | null>(null);

  if (optimisticId != null && card.activeSessionId === optimisticId) {
    setOptimisticId(null);
  }

  const entries = card.sessionSummaries ?? [];
  const activeId = optimisticId ?? card.activeSessionId;
  const activeEntry = entries.find((e) => e.id === activeId);

  return (
    <div className="flex max-w-full items-center gap-(--space-xs) overflow-x-auto">
      <ToggleGroup
        type="multiple"
        role="group"
        aria-label="Sessions"
        rovingFocus={false}
        variant="segmented"
        value={activeId != null ? [activeId] : []}
        className="overflow-x-auto"
      >
        {entries.map((entry) => {
          let label = entry.lost
            ? `Session ${entry.ordinal} (lost)`
            : `Session ${entry.ordinal}`;
          if (entry.parentOrdinal != null) {
            label += `, built from Session ${entry.parentOrdinal}`;
          }
          return (
            <ToggleGroupItem
              key={entry.id}
              value={entry.id}
              aria-label={label}
              title={label}
              onClick={() => {
                setOptimisticId(entry.id);
                onSwitch(card.id, entry.id);
              }}
              className={
                entry.lost
                  ? "text-destructive-text hover:text-destructive-text"
                  : undefined
              }
            >
              {entry.ordinal}
            </ToggleGroupItem>
          );
        })}
      </ToggleGroup>
      {activeEntry?.parentOrdinal != null && (
        <span className="flex-none text-sm whitespace-nowrap text-muted-foreground">
          {`· from ${activeEntry.parentOrdinal}`}
        </span>
      )}
    </div>
  );
}
