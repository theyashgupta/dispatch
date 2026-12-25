import type { ReactNode } from "react";
import { messageTime } from "../../../shared/message-time.js";
import { CopyButtonControl } from "@/components/CopyButton";
import { useCopy } from "@/components/ui/hooks/use-copy";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

interface MessageMetaProps {
  at?: string;
  text: string;
  user: boolean;
  children?: ReactNode;
}

export function MessageMeta({ at, text, user, children }: MessageMetaProps) {
  const { copy, status } = useCopy();
  const time = messageTime(at);
  return (
    <div
      className={cn(
        "relative flex h-6 shrink-0 items-center gap-x-(--space-xs) text-xs text-muted-foreground",
        user && "flex-row-reverse",
        !status &&
          "opacity-0 group-focus-within/message:opacity-100 group-hover/message:opacity-100 pointer-coarse:opacity-100",
      )}
    >
      {(!user || text.length > 0) && (
        <CopyButtonControl
          label={user ? "Copy message" : "Copy answer"}
          status={status}
          onCopy={() => void copy(text)}
        />
      )}
      {children}
      {time && (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <time
                dateTime={at}
                tabIndex={0}
                className="relative rounded-sm whitespace-nowrap tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <span aria-hidden="true">{time.label}</span>
                <span className="sr-only">{time.tooltip}</span>
              </time>
            </TooltipTrigger>
            <TooltipContent>{time.tooltip}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      )}
    </div>
  );
}
