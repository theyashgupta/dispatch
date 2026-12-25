import { Check, Copy, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { CopySource, CopyStatus } from "@/components/ui/hooks/copy";
import { useCopy } from "@/components/ui/hooks/use-copy";
import { cn } from "@/lib/utils";

interface CopyButtonProps {
  source: CopySource;
}

export function CopyButton({ source }: CopyButtonProps) {
  const { status, copy } = useCopy();
  return (
    <CopyButtonControl
      label={"command" in source ? "Copy command" : "Copy code"}
      status={status}
      onCopy={() => void copy(source)}
    />
  );
}

interface CopyButtonControlProps {
  label: "Copy code" | "Copy command" | "Copy message" | "Copy answer";
  status: CopyStatus | null;
  onCopy: () => void;
}

export function CopyButtonControl({
  label,
  status,
  onCopy,
}: CopyButtonControlProps) {
  const Icon = status === null ? Copy : status === "Copied" ? Check : X;
  return (
    <>
      <Button
        type="button"
        aria-label={label}
        variant="ghost"
        size="icon-sm"
        className={cn(
          "motion-reduce:transition-none",
          (label === "Copy answer" || label === "Copy message") && "size-6",
          label === "Copy command" && "absolute top-1 right-1",
          label === "Copy command" &&
            !status &&
            "group-focus-within/copy:opacity-100 group-hover/copy:opacity-100 focus-visible:opacity-100 [@media(hover:hover)]:opacity-0",
        )}
        onClick={onCopy}
      >
        <Icon aria-hidden="true" />
      </Button>
      <span role="status" className="sr-only">
        {status}
      </span>
    </>
  );
}
