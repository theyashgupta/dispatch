import { Fragment, useEffect, useState, type ReactNode } from "react";
import {
  ArrowDown,
  Ellipsis,
  Eraser,
  CircleParking,
  Play,
  MessageCircleQuestion,
  MessageSquare,
  Trash2,
  Upload,
} from "lucide-react";
import type {
  BoardKey,
  Card as CardModel,
  Column,
  UnwindDestination,
} from "../../../../shared/types.js";
import { ClearContextDialog } from "@/components/chat/ClearContextDialog";
import type { ClearContext } from "../../../../shared/chat-commands.js";
import { CursorMark } from "@/components/icons/brands/CursorMark";
import { VsCodeMark } from "@/components/icons/brands/VsCodeMark";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { moreMenuItems, moveBoardBlock } from "../domain/panel-actions";
import { MoveBoardMenuItem } from "./MoveBoardMenuItem";
import { UnwindMenuItem } from "./UnwindMenuItem";

const RESET_TITLE =
  "Undo the start: delete the session, workspace and branch, then return to Inbox";

interface PanelMoreMenuProps {
  card: CardModel;
  onMove: (id: string, column: Column) => void;
  onUnwindRequest?: (id: string, to: UnwindDestination) => void;
  onResetRequest?: (id: string) => void;
  onSyncRequest?: (id: string) => void;
  onCleanupRequest?: (id: string) => void;
  moveBoards?: { key: BoardKey; name: string }[];
  onMoveBoard?: (id: string, board: BoardKey) => void;
  onAsk?: () => void;
  onResumeParked?: () => void;
  resuming?: boolean;
  onPark?: () => void;
  parking?: boolean;
  onOpenChat?: () => void;
  onOpenCode?: () => void;
  onOpenCursor?: () => void;
  clear?: ClearContext | null;
}

export function PanelMoreMenu({
  card: c,
  onMove,
  onUnwindRequest,
  onResetRequest,
  onSyncRequest,
  onCleanupRequest,
  moveBoards,
  onMoveBoard,
  onAsk,
  onResumeParked,
  resuming,
  onPark,
  parking,
  onOpenChat,
  onOpenCode,
  onOpenCursor,
  clear = null,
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
    cleanup: onCleanupRequest != null,
    moveBoard: onMoveBoard != null && (moveBoards?.length ?? 0) > 0,
    park: onPark != null,
    resume: onResumeParked != null,
    openChat: onOpenChat != null,
  });
  const tools: ReactNode[] = [
    items.includes("chat") && (
      <DropdownMenuItem key="chat" onSelect={onOpenChat}>
        <MessageSquare aria-hidden="true" />
        Open a chat
      </DropdownMenuItem>
    ),
    clear !== null && (
      <DropdownMenuItem
        key="clear"
        disabled={clear.disabledReason !== null}
        title={clear.disabledReason ?? undefined}
        onSelect={clear.onRequest}
      >
        <Eraser aria-hidden="true" />
        Clear context
      </DropdownMenuItem>
    ),
    onAsk && (
      <DropdownMenuItem key="ask" onSelect={onAsk}>
        <MessageCircleQuestion aria-hidden="true" />
        Ask about this
      </DropdownMenuItem>
    ),
    onOpenCode && (
      <DropdownMenuItem key="code" onSelect={onOpenCode}>
        <VsCodeMark />
        Open in VS Code
      </DropdownMenuItem>
    ),
    onOpenCursor && (
      <DropdownMenuItem key="cursor" onSelect={onOpenCursor}>
        <CursorMark />
        Open in Cursor
      </DropdownMenuItem>
    ),
  ].filter(Boolean);
  const card: ReactNode[] = [
    items.includes("park") && (
      <DropdownMenuItem key="park" disabled={parking} onSelect={onPark}>
        <CircleParking aria-hidden="true" />
        {parking ? "Parking…" : "Park session"}
      </DropdownMenuItem>
    ),
    items.includes("resume") && (
      <DropdownMenuItem
        key="resume"
        disabled={resuming}
        onSelect={onResumeParked}
      >
        <Play aria-hidden="true" />
        {resuming ? "Resuming..." : "Resume session"}
      </DropdownMenuItem>
    ),
    items.includes("inbox") && (
      <DropdownMenuItem key="inbox" onSelect={() => onMove(c.id, "inbox")}>
        <ArrowDown aria-hidden="true" />
        Move to Inbox
      </DropdownMenuItem>
    ),
    items.includes("sync") && (
      <DropdownMenuItem
        key="sync"
        disabled={c.syncing === true}
        onSelect={() => onSyncRequest?.(c.id)}
      >
        <Upload aria-hidden="true" />
        {c.syncing === true ? "Syncing…" : "Sync to Linear"}
      </DropdownMenuItem>
    ),
    items.includes("unwind") && unwindIdentifier != null && onUnwindRequest && (
      <UnwindMenuItem
        key="unwind"
        identifier={unwindIdentifier}
        title={
          c.source === "group"
            ? "Take this group apart; members return to the board"
            : "Take this ticket's group apart"
        }
        onSelect={(to) => onUnwindRequest(c.id, to)}
      />
    ),
    items.includes("board") && moveBoards && onMoveBoard && (
      <MoveBoardMenuItem
        key="board"
        identifier={c.identifier}
        boards={moveBoards}
        disabledReason={moveBoardBlock(c)}
        onSelect={(board) => onMoveBoard(c.id, board)}
      />
    ),
  ].filter(Boolean);
  const destructive: ReactNode[] = [
    items.includes("cleanup") && (
      <DropdownMenuItem
        key="cleanup"
        variant="destructive"
        disabled={c.cleaningUp === true}
        onSelect={() => onCleanupRequest?.(c.id)}
      >
        <Trash2 aria-hidden="true" />
        {c.cleaningUp === true ? "Cleaning up…" : "Clean up now"}
      </DropdownMenuItem>
    ),
    items.includes("reset") && (
      <DropdownMenuItem
        key="reset"
        variant="destructive"
        disabled={c.cleaningUp === true}
        title={RESET_TITLE}
        onSelect={() => onResetRequest?.(c.id)}
      >
        <Eraser aria-hidden="true" />
        Reset
      </DropdownMenuItem>
    ),
  ].filter(Boolean);
  const groups = [tools, card, destructive].filter((g) => g.length > 0);
  if (groups.length === 0) return null;

  return (
    <>
      <DropdownMenu modal={false} open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-md" aria-label="More" title="More">
            <Ellipsis aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-48">
          {groups.map((group, i) => (
            <Fragment key={i}>
              {i > 0 && <DropdownMenuSeparator />}
              {group}
            </Fragment>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <ClearContextDialog confirm={clear?.confirm ?? null} />
    </>
  );
}
