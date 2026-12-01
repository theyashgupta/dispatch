import { useEffect, useState } from "react";
import { ArrowDown, ChevronDown, Ellipsis, Eraser, Upload } from "lucide-react";
import type {
  Card as CardModel,
  Column,
  UnwindDestination,
} from "../../../../shared/types.js";
import { isDemoteEligible } from "../../../../shared/demote-eligibility.js";
import { isResetEligible } from "../../../../shared/reset-eligibility.js";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { UnwindMenuItem } from "./UnwindMenuItem";

interface PanelMoreMenuProps {
  card: CardModel;
  onMove: (id: string, column: Column) => void;
  onUnwindRequest?: (id: string, to: UnwindDestination) => void;
  onResetRequest?: (id: string) => void;
  onSyncRequest?: (id: string) => void;
}

export function PanelMoreMenu({
  card: c,
  onMove,
  onUnwindRequest,
  onResetRequest,
  onSyncRequest,
}: PanelMoreMenuProps) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener("resize", close);
    window.addEventListener("orientationchange", close);
    return () => {
      window.removeEventListener("resize", close);
      window.removeEventListener("orientationchange", close);
    };
  }, [open]);

  const unwindIdentifier = c.source === "group" ? c.identifier : c.groupId;
  const canMoveToInbox = c.column === "todo" && isDemoteEligible(c);
  const canSync = c.source === "local";
  const canUnwind = unwindIdentifier != null && onUnwindRequest != null;
  const canReset = isResetEligible(c) && onResetRequest != null;
  if (!canMoveToInbox && !canSync && !canUnwind && !canReset) return null;

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button variant="secondary" size="md">
          <Ellipsis aria-hidden="true" />
          More
          <ChevronDown aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-48">
        {canMoveToInbox && (
          <DropdownMenuItem onSelect={() => onMove(c.id, "inbox")}>
            <ArrowDown aria-hidden="true" />
            Move to Inbox
          </DropdownMenuItem>
        )}
        {canSync && (
          <DropdownMenuItem
            disabled={c.syncing === true}
            onSelect={() => onSyncRequest?.(c.id)}
          >
            <Upload aria-hidden="true" />
            {c.syncing === true ? "Syncing…" : "Sync to Linear"}
          </DropdownMenuItem>
        )}
        {canUnwind && (
          <UnwindMenuItem
            identifier={unwindIdentifier}
            title={
              c.source === "group"
                ? "Take this group apart; members return to the board"
                : "Take this ticket's group apart"
            }
            onSelect={(to) => onUnwindRequest(c.id, to)}
          />
        )}
        {canReset && (
          <>
            {(canMoveToInbox || canSync || canUnwind) && (
              <DropdownMenuSeparator />
            )}
            <DropdownMenuItem
              variant="destructive"
              disabled={c.cleaningUp === true}
              title="Undo the start: delete the session, workspace and branch, then return to Inbox"
              onSelect={() => onResetRequest(c.id)}
            >
              <Eraser aria-hidden="true" />
              Reset
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
