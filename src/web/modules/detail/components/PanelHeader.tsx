import {
  ArrowLeft,
  ArrowUp,
  ChevronDown,
  ExternalLink,
  MessageCircleQuestion,
  Play,
  X,
} from "lucide-react";
import type {
  BoardKey,
  Card as CardModel,
  Column,
  UnwindDestination,
} from "../../../../shared/types.js";
import { SessionLamp } from "@/components/badges/SessionLamp";
import { isWebUrl } from "../../../../shared/web-url.js";
import { LinearStateChip } from "@/components/badges/LinearStateChip";
import { TeamCycleText } from "@/components/badges/TeamCycleText";
import { CursorMark } from "@/components/icons/brands/CursorMark";
import { VsCodeMark } from "@/components/icons/brands/VsCodeMark";
import { ExternalTextLink } from "@/components/ExternalTextLink";
import { Button } from "@/components/ui/button";
import { SidePanelExpandToggle } from "@/components/ui/side-panel";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { showsParkedLamp } from "../domain/session-flow";
import type { ReviewHeader } from "../domain/review-header";
import { movedFromText, showStartButton } from "../domain/panel-actions";
import { useNarrowerThan } from "../hooks/use-narrower-than";
import type { ClearContext } from "../../../../shared/chat-commands.js";
import { PanelMoreMenu } from "./PanelMoreMenu";
import { ReviewPrBlock } from "./ReviewPrBlock";

const TIGHT_HEADER_PX = 420;

interface PanelHeaderProps {
  card: CardModel | null;
  editors?: { code: boolean; cursor: boolean };
  chatFocus: boolean;
  detailsExpanded: boolean;
  onToggleDetails: () => void;
  fullscreen: boolean;
  onToggleFullscreen: () => void;
  onClose: () => void;
  docked: boolean;
  takeover: boolean;
  narrowPanel: boolean;
  onOpenEditor: (id: string, editor: "code" | "cursor") => void;
  onMove: (id: string, column: Column) => void;
  onStartRequest?: (id: string) => void;
  onCleanupRequest?: (id: string) => void;
  onUnwindRequest?: (id: string, to: UnwindDestination) => void;
  onResetRequest?: (id: string) => void;
  onSyncRequest?: (id: string) => void;
  onAskRequest?: (card: CardModel) => void;
  onResumeParked?: () => void;
  resuming?: boolean;
  onPark?: () => void;
  parking?: boolean;
  onOpenChatRequest?: (card: CardModel) => void;
  moveBoards?: { key: BoardKey; name: string }[];
  onMoveBoard?: (id: string, board: BoardKey) => void;
  reviewHeader?: ReviewHeader | null;
  costLine?: string | null;
  clear?: ClearContext | null;
}

export function PanelHeader({
  card: c,
  editors,
  chatFocus,
  detailsExpanded,
  onToggleDetails,
  fullscreen,
  onToggleFullscreen,
  onClose,
  docked,
  takeover,
  narrowPanel,
  onOpenEditor,
  onMove,
  onStartRequest,
  onCleanupRequest,
  onUnwindRequest,
  onResetRequest,
  onSyncRequest,
  onAskRequest,
  onResumeParked,
  resuming,
  onPark,
  parking,
  onOpenChatRequest,
  moveBoards,
  onMoveBoard,
  reviewHeader,
  costLine,
  clear = null,
}: PanelHeaderProps) {
  const movedFrom = c == null ? null : movedFromText(c);
  const [headerRef, tight] = useNarrowerThan<HTMLDivElement>(TIGHT_HEADER_PX);
  const compact = narrowPanel || tight;
  const linearUrl =
    c != null && (c.source ?? "linear") === "linear" && isWebUrl(c.url)
      ? c.url
      : null;
  const canCode = editors?.code === true && c?.workspacePath != null;
  const canCursor = editors?.cursor === true && c?.workspacePath != null;
  const closeButton = !docked && (
    <Button
      variant="ghost"
      size="icon-md"
      className={cn(takeover && "size-11")}
      onClick={(event) => {
        event.currentTarget.blur();
        onClose();
      }}
      aria-label={takeover ? "Back to board" : "Close panel"}
    >
      {takeover ? <ArrowLeft aria-hidden="true" /> : <X aria-hidden="true" />}
    </Button>
  );
  const identifier =
    c == null ? null : linearUrl != null ? (
      <ExternalTextLink
        href={linearUrl}
        className="inline-flex shrink-0 items-center gap-(--space-xs) font-mono text-xs font-semibold whitespace-nowrap text-(--accent-text) no-underline hover:underline"
      >
        {c.identifier}
        <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
      </ExternalTextLink>
    ) : (
      <span className="shrink-0 font-mono text-xs font-semibold whitespace-nowrap text-muted-foreground">
        {c.identifier}
      </span>
    );

  return (
    <div className="@container/header flex flex-col gap-(--space-sm) border-b border-border px-(--space-lg) py-(--space-sm)">
      <div
        ref={headerRef}
        className="flex min-h-9 min-w-0 items-center gap-(--space-sm)"
      >
        {takeover && closeButton}
        <div className="flex min-w-0 flex-1 items-center gap-(--space-sm)">
          <div className="flex min-w-0 items-center gap-(--space-sm)">
            {identifier}
            {c?.linearState && (
              <span className="flex max-w-28 shrink-0 [&>*]:max-w-full @max-2xl/header:[&>*]:bg-transparent @max-2xl/header:[&>*]:px-0.5 @max-2xl/header:[&>*>span]:sr-only">
                <LinearStateChip card={c} />
              </span>
            )}
            <h1
              title={c?.title}
              className="m-0 min-w-0 truncate text-base font-medium text-foreground"
            >
              {c?.title}
            </h1>
          </div>
          {chatFocus && (
            <Button
              variant="ghost"
              size="icon-sm"
              className="-ml-(--space-xs) shrink-0 text-muted-foreground"
              aria-expanded={detailsExpanded}
              aria-label="Details"
              title={detailsExpanded ? "Hide details" : "Show details"}
              onClick={onToggleDetails}
            >
              <ChevronDown
                aria-hidden="true"
                className={cn(
                  "motion-safe:transition-transform motion-safe:duration-(--motion-fast)",
                  detailsExpanded && "rotate-180",
                )}
              />
            </Button>
          )}
          {c && (
            <span className="hidden min-w-0 items-center gap-(--space-sm) @2xl/header:flex">
              <TeamCycleText card={c} />
              {costLine && (
                <span className="flex-none text-xs text-muted-foreground">
                  {costLine}
                </span>
              )}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-(--space-xs)">
          {c && showsParkedLamp(c) && <SessionLamp state="released" />}
          {c?.cleaningUp === true && (
            <span
              role="status"
              className="inline-flex items-center gap-(--space-xs) px-(--space-xs) text-xs text-muted-foreground"
            >
              <Spinner aria-hidden="true" />
              {!compact && "Cleaning up…"}
              {compact && <span className="sr-only">Cleaning up…</span>}
            </span>
          )}
          {c?.column === "inbox" && (
            <Button
              variant="primary"
              size={compact ? "icon-md" : "md"}
              onClick={() => onMove(c.id, "todo")}
              aria-label="Promote to To Do"
              title="Promote to To Do"
            >
              <ArrowUp aria-hidden="true" />
              {compact ? null : fullscreen ? "Promote to To Do" : "Promote"}
            </Button>
          )}
          {c && onStartRequest && showStartButton(c, true) && (
            <Button
              variant="primary"
              size={compact ? "icon-md" : "md"}
              disabled={c.provisioningStep != null}
              aria-label="Start"
              onClick={() => onStartRequest(c.id)}
            >
              <Play aria-hidden="true" />
              {!compact && "Start"}
            </Button>
          )}
          {!compact && c && onAskRequest && (
            <Button
              variant="ghost"
              size="icon-md"
              aria-label="Ask about this"
              title="Ask about this"
              onClick={() => onAskRequest(c)}
            >
              <MessageCircleQuestion aria-hidden="true" />
            </Button>
          )}
          {!compact && c && canCode && (
            <Button
              variant="ghost"
              size="icon-md"
              aria-label="Open in VS Code"
              onClick={() => onOpenEditor(c.id, "code")}
            >
              <VsCodeMark />
            </Button>
          )}
          {!compact && c && canCursor && (
            <Button
              variant="ghost"
              size="icon-md"
              aria-label="Open in Cursor"
              onClick={() => onOpenEditor(c.id, "cursor")}
            >
              <CursorMark />
            </Button>
          )}
          {c && (
            <PanelMoreMenu
              card={c}
              clear={clear}
              onMove={onMove}
              onResumeParked={onResumeParked}
              resuming={resuming}
              onPark={onPark}
              parking={parking}
              onUnwindRequest={onUnwindRequest}
              onResetRequest={onResetRequest}
              onSyncRequest={onSyncRequest}
              onCleanupRequest={onCleanupRequest}
              moveBoards={moveBoards}
              onMoveBoard={onMoveBoard}
              onAsk={
                compact && onAskRequest ? () => onAskRequest(c) : undefined
              }
              onOpenChat={
                onOpenChatRequest ? () => onOpenChatRequest(c) : undefined
              }
              onOpenCode={
                compact && canCode
                  ? () => onOpenEditor(c.id, "code")
                  : undefined
              }
              onOpenCursor={
                compact && canCursor
                  ? () => onOpenEditor(c.id, "cursor")
                  : undefined
              }
            />
          )}
          {chatFocus && !docked && !takeover && (
            <SidePanelExpandToggle
              size="icon-md"
              expanded={fullscreen}
              onToggleExpand={onToggleFullscreen}
              expandLabel="Enter fullscreen"
              collapseLabel="Exit fullscreen"
            />
          )}
          {!takeover && closeButton}
        </div>
      </div>
      {movedFrom != null && (
        <p className="m-0 font-mono text-xs text-muted-foreground">
          {movedFrom}
        </p>
      )}
      {reviewHeader != null && (!chatFocus || detailsExpanded) && (
        <ReviewPrBlock {...reviewHeader} />
      )}
    </div>
  );
}
