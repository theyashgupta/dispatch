import { useEffect, useState, type ComponentType, type SVGProps } from "react";
import { ClaudeMark } from "@/components/icons/brands/ClaudeMark";
import { Bot, Check, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Kbd } from "@/components/ui/kbd";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { NEXT_TURN_NOTE } from "../../../shared/composer-model.js";
import {
  isPickerShortcut,
  pickerSummary,
  type PickerPick,
  type PickerProvider,
  type PickerSelection,
  type ComposerModel,
} from "../../../shared/model-picker.js";

const PROVIDER_ICON: Record<string, ComponentType<SVGProps<SVGSVGElement>>> = {
  claude: ClaudeMark,
};

function ProviderIcon({
  icon,
  className,
}: {
  icon: string;
  className?: string;
}) {
  const Icon = PROVIDER_ICON[icon];
  if (Icon === undefined)
    return (
      <Bot
        aria-hidden="true"
        data-provider-icon="fallback"
        className={className}
      />
    );
  return (
    <Icon aria-hidden="true" data-provider-icon={icon} className={className} />
  );
}

interface ModelPickerPanelProps {
  listMessage?: string;
  providers: readonly PickerProvider[];
  selection: PickerSelection;
  onPick: (pick: PickerPick) => void;
}

export function ModelPickerPanel({
  listMessage,
  providers,
  selection,
  onPick,
}: ModelPickerPanelProps) {
  const [query, setQuery] = useState("");
  const [railId, setRailId] = useState(selection.providerId);
  const rail = providers.find((p) => p.id === railId) ?? providers[0];
  if (listMessage || !rail)
    return (
      <div role="status" className="p-4 text-sm text-muted-foreground">
        {listMessage ?? "No models available."}
      </div>
    );
  const listed = query.trim() === "" ? [rail] : providers;
  const current = providers
    .find((p) => p.id === selection.providerId)
    ?.models.find((m) => m.id === selection.modelId);
  return (
    <div className="flex flex-col">
      <div className="flex max-h-86.5 min-h-0 max-sm:max-h-none max-sm:flex-col">
        <div className="flex min-w-0 flex-1">
          {query.trim() === "" && (
            <div
              role="tablist"
              aria-label="Providers"
              aria-orientation="vertical"
              className={cn(
                "flex shrink-0 flex-col gap-(--space-xs) bg-muted/30 p-(--space-xs)",
                providers.length > 1 ? "w-24" : "w-11",
              )}
            >
              {providers.map((p) => (
                <Button
                  key={p.id}
                  variant="ghost"
                  size="icon-md"
                  role="tab"
                  aria-selected={p.id === rail.id}
                  aria-label={p.label}
                  title={p.label}
                  onClick={() => setRailId(p.id)}
                  className={cn(
                    "relative w-full aria-selected:bg-accent",
                    providers.length > 1
                      ? "h-9 justify-start gap-1 px-1"
                      : "aspect-square h-auto",
                  )}
                >
                  <ProviderIcon icon={p.icon} className="size-5" />
                  {providers.length > 1 && (
                    <span className="truncate text-xs">{p.label}</span>
                  )}
                  {p.id === rail.id && (
                    <span className="pointer-events-none absolute right-0 h-5 w-0.75 rounded-full bg-primary" />
                  )}
                </Button>
              ))}
            </div>
          )}
          <div className="flex min-w-0 flex-1 flex-col">
            {listed.map(
              (p) =>
                p.disabledReason && (
                  <div
                    key={p.id}
                    role="status"
                    className="px-3 py-2 text-sm text-muted-foreground"
                  >
                    {p.disabledReason}{" "}
                    {p.settings && (
                      <a
                        className="inline-flex min-h-6 items-center underline"
                        href="#/settings/accounts"
                      >
                        Settings
                      </a>
                    )}
                  </div>
                ),
            )}
            <Command className="min-h-0 min-w-0 flex-1 bg-transparent">
              <CommandInput
                autoFocus
                value={query}
                onValueChange={setQuery}
                placeholder="Search models..."
                className="px-1.5"
                aria-label="Search models"
              />
              <CommandList className="max-h-none min-h-0 flex-1 p-(--space-xs) max-sm:max-h-60">
                {!rail.disabledReason ||
                query.trim() !== "" ||
                rail.models.length > 0 ? (
                  <CommandEmpty>
                    {rail.models.length === 0 && !query.trim()
                      ? "No models available."
                      : "No model matches."}
                  </CommandEmpty>
                ) : null}
                {listed.map((p) =>
                  p.models.map((m) => {
                    const chosen =
                      p.id === selection.providerId &&
                      m.id === selection.modelId;
                    return (
                      <CommandItem
                        key={`${p.id}:${m.id}`}
                        value={`${p.id}:${m.id}`}
                        disabled={!!p.disabledReason}
                        keywords={[m.label, p.label]}
                        onSelect={() =>
                          onPick({
                            kind: "model",
                            providerId: p.id,
                            modelId: m.id,
                          })
                        }
                        className="min-h-7"
                      >
                        <ProviderIcon icon={p.icon} className="size-4" />
                        <span className="min-w-0 flex-1 truncate">
                          {m.label}
                        </span>
                        {query.trim() !== "" && (
                          <span className="shrink-0 text-xs text-muted-foreground">
                            {p.label}
                          </span>
                        )}
                        {chosen && (
                          <Check
                            aria-label="Current model"
                            className="size-3.5"
                          />
                        )}
                      </CommandItem>
                    );
                  }),
                )}
              </CommandList>
            </Command>
          </div>
        </div>
        {rail.id === selection.providerId &&
          !rail.disabledReason &&
          current !== undefined &&
          current.optionSets.length > 0 && (
            <div className="flex min-h-0 w-48 flex-col overflow-y-auto border-l border-border bg-muted/40 p-(--space-xs) max-sm:w-auto max-sm:border-t max-sm:border-l-0 sm:shrink-0">
              {current.optionSets.map((set) => (
                <div
                  key={set.id}
                  role="radiogroup"
                  aria-label={set.label}
                  className="flex flex-col"
                >
                  <div className="px-2 pt-1.5 pb-1 text-xs font-medium text-muted-foreground">
                    {set.label}
                  </div>
                  {set.choices.map((c) => (
                    <Button
                      key={c.value}
                      variant="ghost"
                      size="sm"
                      role="radio"
                      aria-checked={c.value === set.value}
                      onClick={() =>
                        onPick({
                          kind: "option",
                          providerId: selection.providerId,
                          setId: set.id,
                          value: c.value,
                        })
                      }
                      className="h-8 w-full shrink-0 justify-start px-2 text-sm font-normal"
                    >
                      <span className="min-w-0 flex-1 truncate text-left">
                        {c.label}
                      </span>
                      {c.value === set.value && (
                        <Check aria-hidden="true" className="size-3.5" />
                      )}
                    </Button>
                  ))}
                </div>
              ))}
            </div>
          )}
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
        <span className="min-w-0 flex-1">{NEXT_TURN_NOTE}</span>
        <Kbd>⌘⇧M</Kbd>
      </div>
    </div>
  );
}

interface ComposerModelControlProps {
  model: ComposerModel;
  withStatus: boolean;
}

export function ComposerModelControl({
  model,
  withStatus,
}: ComposerModelControlProps) {
  const [open, setOpen] = useState(false);
  const locked = model.disabledReason !== null || model.pending;
  const summary = pickerSummary(model.providers, model.selection);
  const change = (next: boolean) => {
    if (next && locked) return;
    if (next) model.onOpen();
    setOpen(next);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isPickerShortcut(e) || e.repeat) return;
      e.preventDefault();
      if (locked) return;
      setOpen((was) => {
        if (!was) model.onOpen();
        return !was;
      });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [locked, model]);

  const picker = (
    <Popover open={open && !locked} onOpenChange={change}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className={cn(
            "max-w-48 min-w-0 gap-1.5 text-xs data-[state=open]:bg-accent sm:max-w-56",
            withStatus && "flex-auto shrink",
          )}
          disabled={locked}
          aria-label={`Model: ${summary.provider?.label ?? model.agentLabel ?? ""} ${summary.model}${summary.option === null ? "" : `, effort ${summary.option}`}`}
          title={model.disabledReason ?? NEXT_TURN_NOTE}
        >
          {model.pending ? (
            <Spinner aria-hidden={true} />
          ) : (
            summary.provider !== null && (
              <ProviderIcon icon={summary.provider.icon} className="size-4" />
            )
          )}
          {model.providers.length > 1 && summary.provider && (
            <span className="max-w-16 truncate max-sm:sr-only">
              {summary.provider.label}
            </span>
          )}
          {withStatus ? (
            <span className="grid min-w-0 text-foreground">
              <span className="col-start-1 row-start-1 line-clamp-1 text-left break-all whitespace-normal">
                {summary.model}
              </span>
              <span
                aria-hidden="true"
                className="invisible col-start-1 row-start-1 -mr-(--composer-reserve) h-0 min-w-min overflow-hidden whitespace-pre"
              >
                {summary.model.slice(0, 8)}
                <span className="inline-block max-w-(--composer-reserve) overflow-hidden">
                  {summary.model.slice(8)}
                </span>
              </span>
            </span>
          ) : (
            <span className="min-w-0 truncate text-foreground">
              {summary.model}
            </span>
          )}
          {summary.option !== null && (
            <span className="max-w-20 shrink-0 truncate">{summary.option}</span>
          )}
          <ChevronDown aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        className="w-screen max-w-138 overflow-hidden p-0"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          const content = e.currentTarget;
          if (content instanceof HTMLElement) {
            content.querySelector("input")?.focus();
          }
        }}
      >
        <ModelPickerPanel
          listMessage={model.listMessage}
          providers={model.providers}
          selection={model.selection}
          onPick={(pick) => {
            model.onPick(pick);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
  return withStatus ? (
    <span className="mr-(--composer-reserve) flex w-min max-w-max min-w-0 grow-100">
      {picker}
    </span>
  ) : (
    picker
  );
}
