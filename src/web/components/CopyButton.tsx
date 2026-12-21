import { Check, Copy, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { CopySource } from "@/components/ui/hooks/copy";
import { useCopy } from "@/components/ui/hooks/use-copy";
import { cn } from "@/lib/utils";

interface CopyButtonProps {
  source: CopySource;
}

export function CopyButton({ source }: CopyButtonProps) {
  const { status, copy } = useCopy(source);
  const Icon = status === null ? Copy : status === "Copied" ? Check : X;
  return (
    <>
      <Button
        type="button"
        aria-label={"command" in source ? "Copy command" : "Copy code"}
        variant="ghost"
        size={status ? "sm" : "icon-sm"}
        className={cn(
          "absolute top-1 right-1 motion-reduce:transition-none",
          status && "px-1 text-xs",
          !status &&
            "group-focus-within/copy:opacity-100 group-hover/copy:opacity-100 focus-visible:opacity-100 [@media(hover:hover)]:opacity-0",
        )}
        onClick={() => void copy()}
      >
        <Icon aria-hidden="true" />
        {status}
      </Button>
      <span role="status" className="sr-only">
        {status}
      </span>
    </>
  );
}
