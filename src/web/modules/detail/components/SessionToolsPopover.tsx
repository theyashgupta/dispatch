import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

interface SessionToolsPopoverProps {
  label: ReactNode;
  children: ReactNode;
}

export function SessionToolsPopover({
  label,
  children,
}: SessionToolsPopoverProps) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm">
          <span className="sr-only">Session tools</span>
          {label}
          <ChevronDown aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="flex w-auto max-w-(--radix-popover-content-available-width) flex-wrap items-center gap-(--space-sm) p-(--space-sm)"
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}
