import { useEffect, useState } from "react";
import { ArrowDown, ChevronDown, Ellipsis, Eraser, Upload } from "lucide-react";
import type {
  Card as CardModel,
  Column,
  UnwindDestination,
} from "../../../../shared/types.js";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { moreMenuItems } from "../domain/panel-actions";
import { UnwindMenuItem } from "./UnwindMenuItem";

const RESET_TITLE =
  "Undo the start: delete the session, workspace and branch, then return to Inbox";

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
  const items = moreMenuItems(c, {
    unwind: onUnwindRequest != null,
    reset: onResetRequest != null,
  });
  const canMoveToInbox = items.includes("inbox");
  const canSync = items.includes("sync");
  const canUnwind = unwindIdentifier != null && onUnwindRequest != null;
  const canReset = items.includes("reset") && onResetRequest != null;
  if (items.length === 0) return null;

  if (items.length === 1) {
    const only = items[0];
    if (only === "inbox") {
      return (
        <Button
          variant="secondary"
          size="md"
          onClick={() => onMove(c.id, "inbox")}
        >
          <ArrowDown aria-hidden="true" />
          Move to Inbox
        </Button>
      );
    }
    if (only === "sync") {
      return (
        <Button
          variant="secondary"
          size="md"
          disabled={c.syncing === true}
          onClick={() => onSyncRequest?.(c.id)}
        >
          <Upload aria-hidden="true" />
          {c.syncing === true ? "Syncing…" : "Sync to Linear"}
        </Button>
      );
    }
    if (only === "reset" && canReset) {
      return (
        <Button
          variant="ghost"
          size="md"
          className="text-destructive-text"
          disabled={c.cleaningUp === true}
          title={RESET_TITLE}
          onClick={() => onResetRequest(c.id)}
        >
          <Eraser aria-hidden="true" />
          Reset
        </Button>
      );
    }
  }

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
              title={RESET_TITLE}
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
