import {
  Check,
  ChevronDown,
  ChevronRight,
  Layers,
  Play,
  Plus,
  RotateCw,
  TriangleAlert,
} from "lucide-react";
import type {
  Card as CardModel,
  Column as ColumnId,
} from "../../../../shared/types.js";
import {
  canStartAnotherSession,
  parkedWithoutConversation,
} from "../../../../shared/session-park.js";
import { formatAge, nowMs } from "../../../../shared/format-age.js";
import { formatCleanupCountdown } from "../../../../shared/format-cleanup-countdown.js";
import {
  errorCopy,
  needsAttention as getNeedsAttention,
} from "../../../../shared/card-attention.js";
import { cardPrs } from "../../../../shared/card-prs.js";
import { hasLiveSession } from "../../../../shared/stream-session.js";
import { GoneBadge } from "@/components/badges/GoneBadge";
import { LinearStateChip } from "@/components/badges/LinearStateChip";
import { PrBadge } from "@/components/badges/PrBadge";
import {
  PrOverflowChip,
  PR_CHIP_CAP,
} from "@/components/badges/PrOverflowChip";
import { SourceBadge } from "@/components/badges/SourceBadge";
import { SessionLamp } from "@/components/badges/SessionLamp";
import { PRIORITY_DOT } from "@/components/badges/priority-dot";
import { MemberRow } from "@/components/MemberRow";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Card, cardVariants } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { linearStateMatchesColumn } from "@/modules/board/domain/card-marks";
import { isMultiSelectable } from "@/modules/board/domain/drag-selection";
import { pendingWorkLine } from "@/modules/board/domain/pending-work";
import { showsSessionRecovery } from "@/modules/board/domain/session-recovery";
import { BlockedByChip } from "./BlockedByChip";
import { GroupPrRow } from "./GroupPrRow";
import { MoveToPicker } from "./MoveToPicker";

interface CardViewProps {
  card: CardModel;
  selected: boolean;
  multiSelected?: boolean;
  showDot: boolean;
  showGone: boolean;
  hover: boolean;
  pressed?: boolean;
  elevated?: boolean;
  dimmed?: boolean;
  rootRef?: React.Ref<HTMLDivElement>;
  domProps?: Omit<React.HTMLAttributes<HTMLDivElement>, "style" | "className">;
  expanded?: boolean;
  onToggleExpand?: () => void;
  members?: CardModel[];
  isCarousel?: boolean;
  resuming?: boolean;
  resumeFailed?: boolean;
  watchdogFired?: boolean;
  resumeFailureCopy?: string;
  blocker?: { label: string; title: string } | null;
  hiddenSource?: string | null;
  onMoveTo?: (cardId: string, column: ColumnId) => void;
  onRetryStart?: (card: CardModel) => void;
  onRestart?: (card: CardModel) => void;
  onStartAnother?: (cardId: string) => void;
  onResume?: () => void;
}

const NOTICE_ALERT_CLASS =
  "items-center has-[>svg]:grid-cols-[--spacing(3)_1fr] has-[>svg]:gap-x-1 [&>svg]:size-3 [&>svg]:shrink-0 [&>svg]:translate-y-0";
const NOTICE_TITLE_CLASS =
  "line-clamp-none leading-(--line-label) font-semibold tracking-normal";
const MUTED_LINE_CLASS =
  "mt-(--space-xs) truncate text-sm font-normal text-muted-foreground";
const QUESTION_LINE_CLASS =
  "mt-(--space-xs) line-clamp-3 text-sm font-normal wrap-break-word text-muted-foreground";

interface CardNoticeProps {
  variant?: "destructive" | "muted";
  icon?: boolean;
  title?: string;
  children: React.ReactNode;
}

function CardNotice({
  variant = "destructive",
  icon = false,
  title,
  children,
}: CardNoticeProps) {
  return (
    <Alert variant={variant} className={NOTICE_ALERT_CLASS} title={title}>
      {icon && <TriangleAlert aria-hidden="true" />}
      <AlertTitle className={NOTICE_TITLE_CLASS}>{children}</AlertTitle>
    </Alert>
  );
}

export function CardView({
  card,
  selected,
  multiSelected = false,
  showDot,
  showGone,
  hover,
  pressed = false,
  elevated = false,
  dimmed = false,
  rootRef,
  domProps,
  expanded,
  onToggleExpand,
  members,
  isCarousel = false,
  resuming = false,
  resumeFailed = false,
  watchdogFired = false,
  resumeFailureCopy,
  blocker,
  hiddenSource = null,
  onMoveTo,
  onRetryStart,
  onRestart,
  onStartAnother,
  onResume,
}: CardViewProps) {
  const compact = card.column === "done";
  const isGroup = card.source === "group";
  const prs = cardPrs(card);
  const showRepo = new Set(prs.map((pr) => pr.repo)).size > 1;
  const selectable = isMultiSelectable(card);
  const needsAttention = getNeedsAttention(card);
  const showRecovery = showsSessionRecovery(card);
  const priorityDot = isGroup ? undefined : PRIORITY_DOT[card.priority];
  const memberCount = members?.length ?? 0;
  const lostText =
    card.sessionCount != null && card.sessionCount >= 2
      ? `Session lost, ${card.sessionCount} sessions`
      : "Session lost";
  const startError = card.startError;
  const startErrorCopy =
    startError != null ? errorCopy(startError, card.identifier) : null;
  const sessionCountSuffix =
    card.sessionCount != null ? ` · ${card.sessionCount}` : "";
  const sessionChip =
    card.provisioningStep != null ? (
      <Badge
        tone="neutral"
        title={
          card.sessionCount != null
            ? `Provisioning · ${card.sessionCount} sessions`
            : undefined
        }
      >
        <RotateCw aria-hidden="true" />
        {`Provisioning${sessionCountSuffix}`}
      </Badge>
    ) : hasLiveSession(card) ? (
      <SessionLamp state={card.state ?? "working"} count={card.sessionCount} />
    ) : null;

  const hoverOrSelected = hover || selected;
  const identity = needsAttention
    ? "attention"
    : multiSelected
      ? "multi"
      : !elevated && hoverOrSelected
        ? "hover"
        : "rest";
  const surface = elevated
    ? "elevated"
    : pressed
      ? hoverOrSelected
        ? "pressed-hover"
        : "pressed"
      : hoverOrSelected
        ? "hover"
        : "rest";

  return (
    <Card
      ref={rootRef}
      {...domProps}
      aria-label={
        selectable
          ? multiSelected
            ? "Selected for group"
            : "Not selected for group"
          : undefined
      }
      className={cn(
        cardVariants({
          identity,
          surface,
          density: compact ? "compact" : "default",
          dimmed,
        }),
        "relative cursor-pointer touch-manipulation gap-(--space-xs) transition-[background-color,border-color,color,box-shadow] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
      )}
    >
      {multiSelected && (
        <span
          aria-hidden="true"
          className="absolute top-(--space-xs) left-(--space-xs) flex size-3.5 items-center justify-center rounded-full bg-(--text)"
        >
          <Check
            className="size-2.5 text-(--bg)"
            strokeWidth={2.5}
            aria-hidden="true"
          />
        </span>
      )}

      {showDot && (
        <span
          title="Unseen agent activity"
          className="absolute top-(--space-xs) right-(--space-xs) size-1.5 rounded-full bg-(--text-muted)"
        />
      )}

      <div className="flex items-start justify-between gap-(--space-xs)">
        <div className="flex shrink-0 items-center gap-(--space-xs) leading-(--line-label)">
          {priorityDot && (
            <Badge
              title={priorityDot.label}
              stateColor={priorityDot.color}
              className="size-1.5 rounded-full border-0 bg-(--badge-state) p-0"
            />
          )}
          <span className="font-mono text-xs leading-(--line-label) font-semibold whitespace-nowrap text-muted-foreground">
            {card.identifier}
          </span>
        </div>
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-(--space-xs)">
          {!isGroup && (card.source ?? "linear") !== hiddenSource && (
            <SourceBadge source={card.source ?? "linear"} />
          )}
          {!linearStateMatchesColumn(card) && <LinearStateChip card={card} />}
          {!isGroup &&
            prs
              .slice(0, PR_CHIP_CAP)
              .map((pr) => (
                <PrBadge key={pr.url} pr={pr} showRepo={showRepo} />
              ))}
          {!isGroup && prs.length > PR_CHIP_CAP && (
            <PrOverflowChip hidden={prs.length - PR_CHIP_CAP} />
          )}
          {isGroup && (
            <Badge
              tone="neutral"
              role="img"
              aria-label={
                memberCount === 1 ? "1 ticket" : `${memberCount} tickets`
              }
              title={memberCount === 1 ? "1 ticket" : `${memberCount} tickets`}
            >
              <Layers aria-hidden="true" />
              {memberCount}
            </Badge>
          )}
          {showGone && <GoneBadge />}
          {isGroup && memberCount > 0 && (
            <Button
              variant="ghost"
              size="icon-sm"
              className="size-4.5 [&_svg:not([class*='size-'])]:size-3"
              aria-expanded={expanded ?? false}
              aria-label={expanded ? "Hide members" : "Show members"}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onToggleExpand?.();
              }}
            >
              {expanded ? (
                <ChevronDown aria-hidden="true" />
              ) : (
                <ChevronRight aria-hidden="true" />
              )}
            </Button>
          )}
        </div>
      </div>
      {blocker != null && (
        <div className="flex">
          <BlockedByChip label={blocker.label} title={blocker.title} />
        </div>
      )}

      <div
        className={cn(
          "text-base font-semibold text-foreground",
          compact ? "line-clamp-1" : "line-clamp-2",
        )}
      >
        {card.title}
      </div>

      <GroupPrRow card={card} />

      <div className="flex flex-nowrap items-center gap-(--space-xs)">
        {sessionChip}
        {sessionChip != null && (
          <span className="text-xs text-muted-foreground">·</span>
        )}
        <span className="shrink-0 text-xs text-muted-foreground">
          {formatAge(card.updatedAt, nowMs())}
        </span>
        {isCarousel && onMoveTo && (
          <MoveToPicker
            card={card}
            onSelect={(column) => onMoveTo(card.id, column)}
          />
        )}
      </div>

      {card.syncing === true ? (
        <div className="mt-(--space-xs) text-sm font-semibold text-muted-foreground">
          Syncing to Linear…
        </div>
      ) : startError != null && startErrorCopy != null ? (
        <div className="mt-(--space-xs) flex flex-col gap-(--space-xs)">
          <CardNotice icon>{startErrorCopy.heading}</CardNotice>
          <Button
            variant="secondary"
            size="md"
            className="self-start"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onRetryStart?.(card);
            }}
          >
            <RotateCw aria-hidden="true" />
            Retry
          </Button>
        </div>
      ) : card.provisioningStep != null ? (
        <div className="mt-(--space-xs) text-sm font-semibold text-muted-foreground">
          {card.provisioningStep}
        </div>
      ) : card.sessionLost === true && showRecovery ? (
        <div className="mt-(--space-xs) flex flex-col gap-(--space-xs)">
          <CardNotice icon title={lostText}>
            {lostText}
          </CardNotice>

          {card.workspacePath && parkedWithoutConversation(card) ? (
            canStartAnotherSession(card) && (
              <Button
                variant="secondary"
                size="md"
                className="h-auto min-h-8 max-w-full self-start whitespace-normal"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onStartAnother?.(card.id);
                }}
              >
                <Plus aria-hidden="true" />
                Start another session
              </Button>
            )
          ) : card.workspacePath ? (
            <div className="flex flex-col gap-(--space-xs)">
              {watchdogFired && (
                <CardNotice>
                  {
                    "Still resuming… the board may be catching up. Try Resume again."
                  }
                </CardNotice>
              )}
              {resumeFailed && <CardNotice>{resumeFailureCopy}</CardNotice>}
              <Button
                variant="secondary"
                size="md"
                disabled={resuming}
                aria-busy={resuming || undefined}
                className="self-start"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onResume?.();
                }}
              >
                {resuming ? (
                  <Spinner aria-hidden="true" />
                ) : (
                  <Play aria-hidden="true" />
                )}
                Resume
              </Button>
            </div>
          ) : (
            <Button
              variant="secondary"
              size="md"
              className="self-start"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onRestart?.(card);
              }}
            >
              <RotateCw aria-hidden="true" />
              Restart
            </Button>
          )}
        </div>
      ) : card.syncError != null ? (
        <div className="mt-(--space-xs)">
          <CardNotice icon>{card.syncError}</CardNotice>
        </div>
      ) : pendingWorkLine(card, nowMs()) != null ? (
        <div className={MUTED_LINE_CLASS}>{pendingWorkLine(card, nowMs())}</div>
      ) : card.statusReason != null ? (
        <div className={QUESTION_LINE_CLASS}>{card.statusReason}</div>
      ) : card.startWarning != null && card.startWarning.trim() !== "" ? (
        <div className={MUTED_LINE_CLASS}>{card.startWarning}</div>
      ) : null}

      {card.linearError != null && (
        <div className="mt-(--space-xs)">
          <CardNotice icon>{card.linearError}</CardNotice>
        </div>
      )}

      {card.cleanupWarning != null && card.cleanupWarning.trim() !== "" && (
        <div className="mt-(--space-xs)">
          <div className={MUTED_LINE_CLASS}>{card.cleanupWarning}</div>
        </div>
      )}

      {card.cleanupBlocked != null && card.cleanupBlocked.length > 0 && (
        <div className="mt-(--space-xs)">
          <CardNotice icon>Uncommitted work: cleanup blocked</CardNotice>
        </div>
      )}

      {card.cleaningUp && (
        <div data-testid="cleaning-up" className="mt-(--space-xs)">
          <CardNotice variant="muted">Cleaning up…</CardNotice>
        </div>
      )}

      {card.cleanupBlocked == null &&
        card.cleanupDueAt != null &&
        !card.cleaningUp && (
          <div className="mt-(--space-xs)">
            <div className={MUTED_LINE_CLASS}>
              <span title={new Date(card.cleanupDueAt).toLocaleString()}>
                {formatCleanupCountdown(card.cleanupDueAt, nowMs())}
              </span>
            </div>
          </div>
        )}

      {isGroup && expanded && (
        <div className="mt-(--space-xs) border-t border-border pt-(--space-xs)">
          {(members ?? []).map((member) => (
            <MemberRow key={member.id} member={member} actionable={true} />
          ))}
        </div>
      )}
    </Card>
  );
}
