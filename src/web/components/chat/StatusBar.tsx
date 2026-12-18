import { Fragment } from "react";
import { Ellipsis } from "lucide-react";
import { shortDuration } from "../../../shared/chat-view.js";
import type { SessionStatusBar } from "../../../shared/session-usage.js";
import {
  STATUS_VALUES,
  filterStatusItems,
  parseStatusSelection,
  statusItemId,
} from "../../../shared/status-values.js";
import { useLocalStorage } from "@/components/ui/hooks/use-local-storage";
import { StatusCustomize } from "./StatusCustomize.js";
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

function nameOf(item: Item) {
  const id = statusItemId(item);
  if (id === "window-other") return item.windowLabel ?? "Usage";
  return STATUS_VALUES.find((value) => value.id === id)?.label ?? "Usage";
}

function titleOf(item: Item) {
  const name = nameOf(item);
  return item.kind === "branch" || item.kind === "folder"
    ? name + ", " + (item.title ?? item.text)
    : name;
}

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
  const name = nameOf(item);
  const accessible = name + ", " + item.text;
  const textWidth = item.text.includes("/")
    ? "min-w-(--chat-status-context)"
    : item.text.includes(" ")
      ? "min-w-(--chat-status-weekly)"
      : "min-w-(--chat-status-percent)";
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
      <span className={textWidth}>{item.text}</span>
    </span>
  );
  if (!tokens)
    return (
      <span role="group" title={name} aria-label={accessible}>
        {value}
      </span>
    );
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          type="button"
          className="h-6 justify-start px-0 text-left text-xs font-normal focus-visible:-outline-offset-2"
          title={name}
          aria-label={accessible}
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
        <dl className="grid grid-cols-2 gap-1">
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

function meterWidth(item: Item) {
  switch (item.kind) {
    case "window":
      return item.windowLabel === "5h"
        ? "min-w-(--chat-status-amount) shrink-0"
        : "min-w-(--chat-status-weekly) shrink-0";
    case "budget":
      return "min-w-(--chat-status-budget) shrink-0";
    case "time":
    case "cost":
      return "min-w-(--chat-status-amount) shrink-0";
    case "model":
    case "folder":
    case "branch":
      return "max-w-(--chat-status-name-max) min-w-(--chat-status-name-min) truncate font-sans";
    default:
      return "min-w-(--chat-status-mode) shrink-0 font-sans";
  }
}

function valueText(item: Item) {
  return item.windowLabel
    ? item.text.slice(item.windowLabel.length + 1)
    : item.text;
}

function Meter({ item }: { item: Item }) {
  const reset = resetText(item);
  const name = nameOf(item);
  const valueLabel = name === item.windowLabel ? valueText(item) : item.text;
  const accessible = name + ", " + (item.title ?? valueLabel);
  const value = (
    <span
      role="group"
      title={reset ? undefined : titleOf(item)}
      tabIndex={reset ? 0 : undefined}
      aria-label={reset ? accessible + ", " + reset : accessible}
      className={`text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring ${meterWidth(item)}`}
    >
      {item.windowLabel ? (
        <>
          {item.windowLabel}{" "}
          <span className="inline-block min-w-(--chat-status-percent)">
            {valueText(item)}
          </span>
        </>
      ) : (
        item.text
      )}
    </span>
  );
  if (!reset) return value;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{value}</TooltipTrigger>
      <TooltipContent>
        {name}, {reset}
      </TooltipContent>
    </Tooltip>
  );
}

export function StatusBar({ view }: StatusBarProps) {
  const { items, reserved, tokens, startedAt } = view;
  const [selection, setSelection] = useLocalStorage(
    "dsp.chat.status-values",
    parseStatusSelection,
  );
  const now = useNow(startedAt != null && selection.includes("time"));
  if (!reserved) return null;
  const values = filterStatusItems(items, selection).map((item) =>
    item.kind === "time" && startedAt != null
      ? { ...item, text: shortDuration(now - startedAt) }
      : item,
  );
  const context = values.find((item) => item.kind === "context");
  const rest = values.filter((item) => item.kind !== "context");
  return (
    <div
      data-testid="session-status-bar"
      className="flex h-6 min-w-0 shrink-0 items-center gap-(--space-sm) px-1 text-xs whitespace-nowrap text-muted-foreground"
    >
      {context && <ContextValue item={context} tokens={tokens} />}
      {rest.length > 0 && (
        <TooltipProvider>
          <div className="hidden min-w-0 chat-status-meters items-center overflow-x-auto font-mono tabular-nums @xl/chat:flex">
            {rest.map((item, i) => (
              <Meter key={item.kind + i} item={item} />
            ))}
          </div>
        </TooltipProvider>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-1">
        {values.length > 0 && (
          <Sheet>
            <SheetTrigger asChild>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label="More session values"
                className="size-6 @xl/chat:hidden"
              >
                <Ellipsis />
              </Button>
            </SheetTrigger>
            <SheetContent
              side="bottom"
              aria-describedby={undefined}
              className="max-h-(--chat-status-sheet) overflow-y-auto rounded-t-lg p-5"
            >
              <SheetTitle>Session</SheetTitle>
              <SessionValues values={values} />
            </SheetContent>
          </Sheet>
        )}
        <StatusCustomize selection={selection} onChange={setSelection} />
      </div>
    </div>
  );
}

export function SessionValues({ values }: { values: Item[] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
      {values.map((item, i) => (
        <Fragment key={item.kind + i}>
          <dt className="text-muted-foreground">{nameOf(item)}</dt>
          <dd
            title={titleOf(item)}
            className="text-right font-mono wrap-anywhere tabular-nums"
          >
            {valueText(item)}
            {item.resetsAt && (
              <div className="text-xs text-muted-foreground">
                {resetText(item)}
              </div>
            )}
          </dd>
        </Fragment>
      ))}
    </dl>
  );
}
