import { useState } from "react";
import { ChevronDown, UserRound } from "lucide-react";
import { AccountList } from "@/components/AccountList";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import type { AccountOption } from "../../../shared/account-options.js";

export interface ComposerAccount {
  options: AccountOption[];
  selectedId: string;
  selectedName: string;
  pending: boolean;
  notes: { text: string; error: boolean }[];
  onPick: (id: string) => void;
}

export interface ComposerAccountControlProps {
  account: ComposerAccount;
}

export function ComposerAccountControl({
  account,
}: ComposerAccountControlProps) {
  const [open, setOpen] = useState(false);
  return (
    <Popover
      open={open && !account.pending}
      onOpenChange={(next) => setOpen(next && !account.pending)}
    >
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="max-w-32 min-w-0 shrink gap-1.5 text-xs data-[state=open]:bg-accent sm:max-w-48"
          disabled={account.pending}
          aria-label={`Account: ${account.selectedName}`}
          title={`Account: ${account.selectedName}`}
        >
          {account.pending ? (
            <Spinner aria-hidden={true} />
          ) : (
            <UserRound aria-hidden="true" className="size-4" />
          )}
          <span className="min-w-0 truncate text-foreground @max-md/chat:sr-only">
            {account.selectedName}
          </span>
          <ChevronDown aria-hidden="true" className="@max-md/chat:hidden" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        className="w-64 max-w-(--radix-popover-content-available-width) p-0"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          const content = e.currentTarget;
          if (content instanceof HTMLElement) {
            content.querySelector<HTMLElement>("[cmdk-root]")?.focus();
          }
        }}
      >
        <AccountList
          options={account.options}
          selectedId={account.selectedId}
          onPick={(id) => {
            setOpen(false);
            account.onPick(id);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
