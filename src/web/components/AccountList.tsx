import { Check } from "lucide-react";
import { Command, CommandItem, CommandList } from "@/components/ui/command";
import type { AccountOption } from "../../shared/account-options.js";

export interface AccountListProps {
  options: AccountOption[];
  selectedId: string;
  onPick: (id: string) => void;
}

export function AccountList({ options, selectedId, onPick }: AccountListProps) {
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
