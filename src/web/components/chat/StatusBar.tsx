import { Fragment } from "react";
import { Ellipsis } from "lucide-react";
import { shortDuration } from "../../../shared/chat-view.js";
import type { SessionStatusBar } from "../../../shared/session-usage.js";
import { Button } from "@/components/ui/button";
import { useNow } from "@/components/ui/hooks/use-now";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Progress } from "@/components/ui/progress";
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

type Item = SessionStatusBar["items"][number];
interface StatusBarProps {
  view: SessionStatusBar;
}

const labels = {
  context: "Context",
  window: "Usage",
  model: "Model",
  effort: "Effort",
  budget: "Budget",
  cost: "Cost",
  time: "Session time",
  branch: "Branch",
  folder: "Folder",
  permission: "Permissions",
};

function resetText(item: Item) {
  if (!item.resetsAt || !Number.isFinite(Date.parse(item.resetsAt)))
    return null;
  return (
    "Resets " +
    new Date(item.resetsAt).toLocaleString(undefined, {
      weekday: "short",
      hour: "numeric",
      minute: "2-digit",
    })
  );
}

function ContextValue({
  item,
  tokens,
}: {
  item: Item;
  tokens: SessionStatusBar["tokens"];
}) {
  const color =
    item.level === "high"
      ? "text-destructive-text"
      : item.level === "warn"
        ? "text-(--status-stale)"
        : "";
  const value = (
    <span
      className={`inline-flex items-center gap-1.5 font-mono tabular-nums ${color}`}
    >
      {item.width !== undefined && (
        <Progress
          aria-hidden
          value={item.width}
          tone={
            item.level === "high"
              ? "down"
              : item.level === "warn"
                ? "stale"
                : "ok"
          }
          className="h-1.5 w-12"
        />
      )}
      <span className="min-w-[14ch]">{item.text}</span>
    </span>
  );
  if (!tokens) return value;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          type="button"
          className="h-6 justify-start px-1 text-left text-xs font-normal focus-visible:-outline-offset-2"
          aria-label={`Context details, ${item.text}`}
        >
          {value}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        aria-label="Context details"
        className="w-64 text-sm"
      >
        <h3 className="mb-2 font-medium">Context</h3>
        <dl className="grid grid-cols-[1fr_auto] gap-1">
          {(
            [
              ["Cache read", tokens.cacheRead],
              ["Cache write", tokens.cacheWrite],
              ["Input", tokens.input],
              ["Output", tokens.output],
            ] as const
          ).map(([name, count]) => (
            <Fragment key={name}>
              <dt className="text-muted-foreground">{name}</dt>
              <dd className="text-right font-mono tabular-nums">
                {count.toLocaleString()}
              </dd>
            </Fragment>
          ))}
        </dl>
        <p className="mt-2 border-t pt-2 text-xs text-muted-foreground">
          Output counts toward context on the next turn.
        </p>
      </PopoverContent>
    </Popover>
  );
}

function Meter({ item }: { item: Item }) {
  const reset = resetText(item);
  if (reset)
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            tabIndex={0}
            aria-label={item.text + ", " + reset}
            className="min-w-[12ch] shrink-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
          >
            {item.text}
          </span>
        </TooltipTrigger>
        <TooltipContent>{reset}</TooltipContent>
      </Tooltip>
    );
  if (item.kind === "branch" || item.kind === "folder" || item.kind === "model")
    return (
      <span
        className="max-w-[22ch] min-w-[6ch] truncate font-sans"
        title={item.title ?? item.text}
      >
        {item.text}
      </span>
    );
  const width =
    item.kind === "budget"
      ? "min-w-[16ch]"
      : item.kind === "window"
        ? "min-w-[12ch]"
        : "min-w-[7ch]";
  return (
    <span className={`shrink-0 ${width}`}>
      <span className="sr-only">{labels[item.kind]} </span>
      {item.text}
    </span>
  );
}

export function StatusBar({ view }: StatusBarProps) {
  const { items, reserved, tokens, startedAt } = view;
  const now = useNow(startedAt != null);
  if (!reserved) return null;
  const values = items.map((item) =>
    item.kind === "time" && startedAt != null
      ? { ...item, text: shortDuration(now - startedAt) }
      : item,
  );
  const context = values.find((item) => item.kind === "context");
  const rest = values.filter((item) => item.kind !== "context");
  return (
    <div className="flex h-6 min-w-0 shrink-0 items-center gap-(--space-sm) px-1 text-xs whitespace-nowrap text-muted-foreground">
      {context && <ContextValue item={context} tokens={tokens} />}
      {rest.length > 0 && (
        <TooltipProvider>
          <div className="hidden min-w-0 [scrollbar-width:none] items-center gap-(--space-sm) overflow-x-auto font-mono tabular-nums @xl/chat:flex @5xl/chat:gap-(--space-md)">
            {rest.map((item, i) => (
              <Meter key={item.kind + i} item={item} />
            ))}
          </div>
        </TooltipProvider>
      )}
      {values.length > 0 && (
        <Sheet>
          <SheetTrigger asChild>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label="More session values"
              className="ml-auto size-6 @xl/chat:hidden"
            >
              <Ellipsis />
            </Button>
          </SheetTrigger>
          <SheetContent
            side="bottom"
            aria-describedby={undefined}
            className="max-h-[85dvh] overflow-y-auto rounded-t-lg p-5"
          >
            <SheetTitle>Session</SheetTitle>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
              {values.map((item, i) => (
                <Fragment key={item.kind + i}>
                  <dt className="text-muted-foreground">{labels[item.kind]}</dt>
                  <dd
                    title={item.title}
                    className="text-right font-mono wrap-anywhere tabular-nums"
                  >
                    {item.text}
                    {item.resetsAt && (
                      <div className="text-xs text-muted-foreground">
                        {resetText(item)}
                      </div>
                    )}
                  </dd>
                </Fragment>
              ))}
            </dl>
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}
