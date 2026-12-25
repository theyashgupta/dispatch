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
}

export function MessageMeta({ at, text, user }: MessageMetaProps) {
  const { copy, status } = useCopy();
  const time = messageTime(at, new Date());
  return (
    <div
      className={cn(
        "mt-1 flex items-center gap-1 text-xs text-muted-foreground",
        user && "flex-row-reverse",
        !status &&
          "opacity-0 group-focus-within/message:opacity-100 group-hover/message:opacity-100 pointer-coarse:opacity-100",
      )}
    >
      <CopyButtonControl
        label={user ? "Copy message" : "Copy answer"}
        status={status}
        onCopy={() => void copy(text)}
      />
      {time && (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <time
                dateTime={at}
                tabIndex={0}
                className="rounded-sm tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                {time.label}
              </time>
            </TooltipTrigger>
            <TooltipContent>{time.tooltip}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      )}
    </div>
  );
}
