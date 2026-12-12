import { useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Command, CommandItem, CommandList } from "@/components/ui/command";
import { Field } from "@/components/ui/field";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import type { AccountOption } from "@/modules/card-actions/domain/account-choice";
import { ModalFieldLabel } from "./ModalFieldLabel";

export interface StartAccountSectionProps {
  options: AccountOption[];
  selectedId: string;
  sourceText: string | null;
  note: string | null;
  onPick: (id: string) => void;
}

interface StartAccountListProps {
  options: AccountOption[];
  selectedId: string;
  onPick: (id: string) => void;
}

export function StartAccountList({
  options,
  selectedId,
  onPick,
}: StartAccountListProps) {
  return (
    <Command
      shouldFilter={false}
      defaultValue={selectedId}
      label="Accounts"
      className="bg-transparent outline-none"
    >
      <CommandList className="max-h-60 p-(--space-xs)">
        {options.map((option) => (
          <CommandItem
            key={option.id}
            value={option.id}
            disabled={option.disabledReason !== null}
            onSelect={() => onPick(option.id)}
            className="min-h-7"
          >
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate">{option.name}</span>
              {option.disabledReason !== null && (
                <span className="text-xs text-muted-foreground">
                  {option.disabledReason}
                </span>
              )}
            </span>
            {option.id === selectedId && (
              <Check aria-label="Current account" className="size-3.5" />
            )}
          </CommandItem>
        ))}
      </CommandList>
    </Command>
  );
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
          <Button
            id="start-account"
            variant="ghost"
            size="sm"
            aria-label={`Account: ${name}${sourceText === null ? "" : `, ${sourceText}`}`}
            aria-describedby={hint === null ? undefined : "start-account-hint"}
            className="w-fit max-w-full min-w-0 justify-start gap-1.5 data-[state=open]:bg-accent"
          >
            <span className="min-w-0 truncate text-foreground">{name}</span>
            {sourceText !== null && (
              <span className="shrink-0 text-muted-foreground">
                {sourceText}
              </span>
            )}
            <ChevronDown aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="w-72 max-w-(--radix-popover-content-available-width) p-0"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            const content = e.currentTarget;
            if (content instanceof HTMLElement) {
              content.querySelector<HTMLElement>("[cmdk-root]")?.focus();
            }
          }}
        >
          <StartAccountList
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
