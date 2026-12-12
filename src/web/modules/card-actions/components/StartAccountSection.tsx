import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { AccountList } from "@/components/AccountList";
import { Field } from "@/components/ui/field";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import type { AccountOption } from "../../../../shared/account-options.js";
import { ModalFieldLabel } from "./ModalFieldLabel";

export interface StartAccountSectionProps {
  options: AccountOption[];
  selectedId: string;
  sourceText: string | null;
  note: string | null;
  onPick: (id: string) => void;
}

export function StartAccountSection({
  options,
  selectedId,
  sourceText,
  note,
  onPick,
}: StartAccountSectionProps) {
  const [open, setOpen] = useState(false);
  if (options.length <= 1) return null;
  const selected = options.find((o) => o.id === selectedId);
  const name = selected?.name ?? selectedId;
  const reason = [selected?.disabledReason, selected?.preselectNote]
    .filter((part) => part != null)
    .join(". ");
  const hint = note ?? (reason === "" ? null : reason);
  return (
    <Field className="flex-none gap-1">
      <ModalFieldLabel htmlFor="start-account">Account</ModalFieldLabel>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            id="start-account"
            aria-label={`Account: ${name}${sourceText === null ? "" : `, ${sourceText}`}`}
            aria-describedby={hint === null ? undefined : "start-account-hint"}
            className="flex h-8 w-full cursor-pointer items-center justify-between gap-2 rounded-md border border-border bg-card px-3 py-1 text-base whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 dark:bg-card dark:hover:bg-input/50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='text-'])]:text-muted-foreground"
          >
            <span className="flex min-w-0 flex-1 items-center gap-2">
              <span className="min-w-0 truncate">{name}</span>
              {sourceText !== null && (
                <span className="shrink-0 text-muted-foreground">
                  {sourceText}
                </span>
              )}
            </span>
            <ChevronDown aria-hidden="true" className="size-4" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="w-(--radix-popover-trigger-width) max-w-(--radix-popover-content-available-width) p-0"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            const content = e.currentTarget;
            if (content instanceof HTMLElement) {
              content.querySelector<HTMLElement>("[cmdk-root]")?.focus();
            }
          }}
        >
          <AccountList
            options={options}
            selectedId={selectedId}
            onPick={(id) => {
              onPick(id);
              setOpen(false);
            }}
          />
        </PopoverContent>
      </Popover>
      {hint !== null && (
        <p id="start-account-hint" className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
    </Field>
  );
}
