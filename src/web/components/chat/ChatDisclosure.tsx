import type { ReactNode, UIEventHandler } from "react";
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
  title?: string;
  variant?: "default" | "strip" | "agent";
  icon?: ReactNode;
  trailing?: ReactNode;
  tone?: "muted" | "error";
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  contentClassName?: string;
  onContentScroll?: UIEventHandler<HTMLDivElement>;
  children?: ReactNode;
}

const ROW =
  "group/row h-auto min-h-6 w-full justify-start gap-1.5 rounded-sm px-0.5 py-0 text-left text-base font-normal whitespace-normal";

function Line({
  icon,
  label,
  trailing,
  variant,
}: Pick<ChatDisclosureProps, "icon" | "label" | "trailing" | "variant">) {
  return (
    <>
      <span
        className="flex size-6 shrink-0 items-center justify-center"
        aria-hidden="true"
      >
        {icon}
      </span>
      <span
        className={cn("min-w-0 flex-auto", variant !== "strip" && "truncate")}
      >
        {label}
      </span>
      {trailing}
    </>
  );
}

export function ChatDisclosure({
  label,
  title,
  variant = "default",
  icon,
  trailing,
  tone = "muted",
  open,
  onOpenChange,
  contentClassName,
  onContentScroll,
  children,
}: ChatDisclosureProps) {
  const toneClass =
    tone === "error" ? "text-destructive-text" : "text-muted-foreground";
  if (children == null) {
    return (
      <div className={cn(ROW, "flex items-center", toneClass)}>
        <Line icon={icon} label={label} trailing={trailing} variant={variant} />
      </div>
    );
  }
  return (
    <Collapsible open={open} onOpenChange={onOpenChange}>
      <CollapsibleTrigger asChild>
        <Button
          title={title}
          variant="ghost"
          className={cn(
            ROW,
            toneClass,
            "hover:text-foreground",
            variant !== "default" &&
              "px-(--space-sm) text-sm focus-visible:-outline-offset-2",
            variant === "strip" &&
              "min-h-8 items-start rounded-2xl py-(--space-xs) leading-6 text-foreground",
            variant === "agent" &&
              "h-8 hover:bg-transparent data-[state=open]:bg-accent",
          )}
        >
          <Line
            icon={icon}
            label={label}
            trailing={trailing}
            variant={variant}
          />
          <ChevronRight
            className={cn(
              "size-3.5 shrink-0 group-data-[state=open]/row:rotate-90 motion-safe:transition motion-safe:duration-(--motion-fast)",
              variant === "strip" && "mt-1",
              variant !== "strip" &&
                "opacity-0 group-hover/row:opacity-100 group-focus-visible/row:opacity-100",
              variant === "default" &&
                "group-data-[state=open]/row:opacity-100 pointer-coarse:opacity-100",
            )}
            aria-hidden="true"
          />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent
        onScroll={onContentScroll}
        className={cn(
          "ms-7 mt-(--space-sm) mb-(--space-sm) flex min-w-0 flex-col gap-(--space-sm) motion-safe:data-[state=closed]:animate-fade-out motion-safe:data-[state=open]:animate-fade-in [&[hidden]]:hidden",
          contentClassName,
        )}
      >
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}
