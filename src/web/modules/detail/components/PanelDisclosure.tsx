import { useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";

interface PanelDisclosureProps {
  label: string;
  count?: number;
  defaultOpen?: boolean;
  toggleLabel?: string;
  children: ReactNode;
}

export function PanelDisclosure({
  label,
  count,
  defaultOpen = true,
  toggleLabel,
  children,
}: PanelDisclosureProps) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger asChild>
        <Button
          variant="ghost"
          aria-label={toggleLabel}
          className="h-7 w-full justify-start gap-1 rounded-none px-0 text-sm font-medium text-muted-foreground hover:bg-transparent hover:text-foreground [&[data-state=open]>svg:first-child]:rotate-90"
        >
          <ChevronRight
            className="transition-transform duration-(--motion-panel-open) ease-(--easing-enter)"
            strokeWidth={2}
            aria-hidden="true"
          />
          {label}
          {count != null && count >= 2 && (
            <span className="font-normal">{count}</span>
          )}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent>{children}</CollapsibleContent>
    </Collapsible>
  );
}
