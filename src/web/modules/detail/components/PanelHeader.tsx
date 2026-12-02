import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  MessageCircleQuestion,
  ArrowLeft,
  ArrowUp,
  Pause,
  Play,
  Trash2,
  X,
} from "lucide-react";
import type {
  Card as CardModel,
  Column,
  UnwindDestination,
} from "../../../../shared/types.js";
import { isWebUrl } from "../../../../shared/web-url.js";
import { LinearStateChip } from "@/components/badges/LinearStateChip";
import { TeamCycleText } from "@/components/badges/TeamCycleText";
import { CursorMark } from "@/components/icons/brands/CursorMark";
import { VsCodeMark } from "@/components/icons/brands/VsCodeMark";
import { ExternalTextLink } from "@/components/ExternalTextLink";
import { LoadingButton } from "@/components/LoadingButton";
import { Button } from "@/components/ui/button";
import { SidePanelExpandToggle } from "@/components/ui/side-panel";
import { cn } from "@/lib/utils";
import { pauseAction } from "@/modules/detail/domain/pause-copy";
import type { ReviewHeader } from "../domain/review-header";
import { showStartButton } from "../domain/panel-actions";
import { PanelMoreMenu } from "./PanelMoreMenu";
import { ReviewPrBlock } from "./ReviewPrBlock";

interface PanelHeaderProps {
  card: CardModel | null;
  editors?: { code: boolean; cursor: boolean };
  hasLiveSession: boolean;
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
  onPauseRequest?: (id: string) => void;
  onResumePausedRequest?: (id: string) => void;
  pausePending?: boolean;
  onAskRequest?: (card: CardModel) => void;
  reviewHeader?: ReviewHeader | null;
  costLine?: string | null;
}

export function PanelHeader({
  card,
  editors,
  hasLiveSession,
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
  onPauseRequest,
  onResumePausedRequest,
  pausePending = false,
  onAskRequest,
  reviewHeader,
  costLine,
}: PanelHeaderProps) {
  const c = card;
  const awaitingCleanup =
    c?.column === "done" && (c.tmuxSession != null || c.workspacePath != null);
  const pauseKind = c ? pauseAction(c) : null;
  const linearUrl =
    c != null && (c.source ?? "linear") === "linear" && isWebUrl(c.url)
      ? c.url
      : null;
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
  return (
    <div className="flex flex-col gap-(--space-sm) border-b border-border px-(--space-lg) py-(--space-md)">
      <div className="flex min-h-8 items-start gap-(--space-sm)">
        {takeover && closeButton}
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-(--space-sm) gap-y-(--space-xs) self-center">
          {c != null &&
            (linearUrl != null ? (
              <ExternalTextLink
                href={linearUrl}
                className="inline-flex shrink-0 items-center gap-(--space-xs) font-mono text-xs font-semibold text-(--accent-text) no-underline hover:underline"
              >
                {c.identifier}
                <ExternalLink className="size-3" aria-hidden="true" />
              </ExternalTextLink>
            ) : (
              <span className="shrink-0 font-mono text-xs font-semibold text-muted-foreground">
                {c.identifier}
              </span>
            ))}
          {c && (
            <span className="flex shrink-0">
              <LinearStateChip card={c} />
            </span>
          )}
          {c && <TeamCycleText card={c} />}
          {costLine && (
            <span className="flex-none text-xs text-muted-foreground">
              {costLine}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center">
          {c && onAskRequest && (
            <Button
              variant="ghost"
              size="icon-md"
              aria-label="Ask about this"
              onClick={() => onAskRequest(c)}
            >
              <MessageCircleQuestion aria-hidden="true" />
            </Button>
          )}
          {editors?.code && c?.workspacePath && (
            <Button
              variant="ghost"
              size="icon-md"
              aria-label="Open in VS Code"
              onClick={() => onOpenEditor(c.id, "code")}
            >
              <VsCodeMark />
            </Button>
          )}
          {editors?.cursor && c?.workspacePath && (
            <Button
              variant="ghost"
              size="icon-md"
              aria-label="Open in Cursor"
              onClick={() => onOpenEditor(c.id, "cursor")}
            >
              <CursorMark />
            </Button>
          )}
          {hasLiveSession && !docked && !takeover && (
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

      <h1
        title={c?.title}
        className="m-0 line-clamp-2 text-lg font-semibold break-words text-foreground"
      >
        {c?.title}
      </h1>

      <div className="flex flex-wrap items-center gap-(--space-sm)">
        {hasLiveSession && (
          <Button
            variant="secondary"
            size="md"
            aria-expanded={detailsExpanded}
            onClick={onToggleDetails}
          >
            {detailsExpanded ? (
              <ChevronDown aria-hidden="true" />
            ) : (
              <ChevronRight aria-hidden="true" />
            )}
            Details
          </Button>
        )}
        {c && (
          <PanelMoreMenu
            card={c}
            onMove={onMove}
            onUnwindRequest={onUnwindRequest}
            onResetRequest={onResetRequest}
            onSyncRequest={onSyncRequest}
          />
        )}
        {c && pauseKind === "pause" && (
          <Button
            variant="secondary"
            size="md"
            disabled={pausePending}
            onClick={() => onPauseRequest?.(c.id)}
            title="Stop Claude and its commands until you resume the loop"
          >
            <Pause aria-hidden="true" />
            Pause
          </Button>
        )}
        {c?.column === "inbox" && (
          <Button
            variant="primary"
            size="md"
            onClick={() => onMove(c.id, "todo")}
            aria-label="Promote to To Do"
            title="Promote to To Do"
          >
            <ArrowUp aria-hidden="true" />
            {narrowPanel ? "Promote" : "Promote to To Do"}
          </Button>
        )}
        {c && pauseKind === "resume" && (
          <Button
            variant="primary"
            size="md"
            disabled={pausePending}
            onClick={() => onResumePausedRequest?.(c.id)}
            title="Continue the paused loop"
          >
            <Play aria-hidden="true" />
            Resume loop
          </Button>
        )}
        {awaitingCleanup && c?.cleaningUp && (
          <LoadingButton variant="secondary" loading title="Cleaning up…">
            {narrowPanel ? "Clean up" : "Clean up now"}
          </LoadingButton>
        )}
        {awaitingCleanup && !c?.cleaningUp && (
          <Button
            variant="secondary"
            size="md"
            onClick={() => c && onCleanupRequest?.(c.id)}
            aria-label="Clean up now"
          >
            <Trash2 aria-hidden="true" />
            {narrowPanel ? "Clean up" : "Clean up now"}
          </Button>
        )}
        {c && onStartRequest && showStartButton(c, true) && (
          <Button
            variant="primary"
            size="md"
            disabled={c.provisioningStep != null}
            onClick={() => onStartRequest(c.id)}
          >
            <Play aria-hidden="true" />
            Start
          </Button>
        )}
      </div>
      {reviewHeader != null && <ReviewPrBlock {...reviewHeader} />}
    </div>
  );
}
