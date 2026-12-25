import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

interface SelectionBarProps {
  count: number;
  startGroupBlocked?: string | null;
  onStartGroup: () => void;
  onClear: () => void;
}

export function SelectionBar({
  count,
  startGroupBlocked,
  onStartGroup,
  onClear,
}: SelectionBarProps) {
  if (count < 2) return null;
  const label = `Start ${count} as group`;
  return (
    <Card className="fixed bottom-[calc(var(--space-xl)+var(--bottom-bar-height,0px))] left-1/2 z-5 w-max max-w-[calc(100vw_-_2*var(--space-lg))] -translate-x-1/2 flex-row flex-wrap items-center justify-center gap-(--space-lg) px-(--space-lg) py-(--space-sm) shadow-(--shadow-float)">
      <span className="text-sm font-semibold text-muted-foreground">
        {count} selected
      </span>
      <span title={startGroupBlocked ?? undefined} className="flex">
        <Button
          variant="primary"
          size="md"
          disabled={startGroupBlocked != null}
          onClick={onStartGroup}
          aria-label={
            startGroupBlocked ? `${label}. ${startGroupBlocked}` : undefined
          }
          title={startGroupBlocked ?? undefined}
        >
          {label}
        </Button>
      </span>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Clear selection"
        onClick={onClear}
      >
        <X aria-hidden="true" />
      </Button>
    </Card>
  );
}
