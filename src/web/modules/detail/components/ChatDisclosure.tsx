import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";

interface ChatDisclosureProps {
  label: ReactNode;
  tone?: "muted" | "error";
  children?: ReactNode;
}

const ROW =
  "h-auto min-h-6 w-full justify-start gap-(--space-xs) rounded-sm px-(--space-xs) py-0.5 text-left text-sm font-normal whitespace-normal";

export function ChatDisclosure({
  label,
  tone = "muted",
  children,
}: ChatDisclosureProps) {
  const toneClass =
    tone === "error" ? "text-destructive-text" : "text-muted-foreground";
  if (children == null) {
    return (
      <div className={cn(ROW, "flex items-center", toneClass)}>
        <span className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="min-w-0 truncate">{label}</span>
      </div>
    );
  }
  return (
    <Collapsible>
      <CollapsibleTrigger asChild>
        <Button
          variant="ghost"
          className={cn(
            ROW,
            toneClass,
            "hover:text-foreground has-[>svg]:px-(--space-xs) [&[data-state=open]>svg:first-child]:rotate-90",
          )}
        >
          <ChevronRight
            className="size-3.5 transition-transform duration-(--motion-fast)"
            aria-hidden="true"
          />
          <span className="min-w-0 flex-auto truncate">{label}</span>
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="mt-(--space-xs) ml-(--space-lg) flex min-w-0 flex-col gap-(--space-sm) border-l border-border pl-(--space-md)">
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}
