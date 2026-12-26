import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  useLocation,
  useRouteContext,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { toast } from "sonner";
import { Bot, Pause, Play, Snowflake, Unplug } from "lucide-react";
import {
  canStartAnotherSession,
  parkedWithoutConversation,
  retryStartAction,
  isParked,
  PARK_REFUSALS,
  RESUMING_TEXT,
} from "../../../../shared/session-park.js";
import { startRefusalText } from "../../../../shared/memory-refusal.js";
import type {
  BoardKey,
  Card as CardModel,
  UnwindDestination,
} from "../../../../shared/types.js";
import { DEFAULT_BOARD_KEY } from "../../../../shared/board-key.js";
import {
  boardSwitchTarget,
  cardBoardSwitch,
} from "../../../../shared/board-select.js";
import { askAboutQuestion } from "../../../../shared/ask.js";
import { cardIdentifiers as identifiersOf } from "../../../../shared/card-identifiers.js";
import { membersOf } from "../../../../shared/group-members.js";
import {
  actionablePinnedMembers,
  selectedCardOf,
} from "../../../../shared/pinned-card.js";
import { pageLocation, routeFromMatch } from "../../../../shared/route.js";
import {
  accountName,
  sessionAccountView,
} from "../../../../shared/session-account-view.js";
import {
  startTarget,
  type StartRequest,
} from "../../../../shared/start-request.js";
import { undoToastCopy } from "../../../../shared/undo-toast.js";
import {
  hasLiveSession as liveSessionOf,
  isStreamCard,
} from "../../../../shared/stream-session.js";
import { useClearContext } from "@/queries/use-clear-context";
import { useAccountsQuery } from "@/queries/accounts-queries";
import { useActivityFeedQuery } from "@/queries/activity-queries";
import { useBoardListQuery } from "@/queries/board-list-queries";
import { restoreArchived } from "@/queries/archive-api";
import { useBoardSnapshot } from "@/queries/board-snapshot-queries";
import { getCard, unwindGroup, type ResumeResult } from "@/queries/cards-api";
import {
  useParkSessionMutation,
  useResumeParkedSessionMutation,
  usePauseCardMutation,
  useResumeCardMutation,
  useResumeTargetQuery,
  useStartCardMutation,
  useStopSessionMutation,
  useUnpauseCardMutation,
} from "@/queries/cards-queries";
import { useOrchestrationSummaryQuery } from "@/queries/orchestration-summary-queries";
import {
  useSessionAccountMove,
  useTerminalMove,
} from "@/queries/session-account-queries";
import { SessionLamp } from "@/components/badges/SessionLamp";
import { Button } from "@/components/ui/button";
import { SidePanel } from "@/components/ui/side-panel";
import { useAppStore } from "@/components/ui/hooks/use-app-store";
import { useLocalStorage } from "@/components/ui/hooks/use-local-storage";
import { useItems } from "@/components/ui/hooks/use-items";
import { stampLastOpened } from "@/components/ui/hooks/use-last-opened";
import { CAROUSEL_QUERY } from "../../../../shared/media-queries.js";
import { useMediaQuery } from "@/components/ui/hooks/use-media-query";
import {
  PanelAccountRow,
  PanelBody,
  PanelEmptyState,
  PanelLoadError,
  PanelLoading,
  PanelReference,
  PanelRow,
} from "@/modules/detail/components/PanelFrame";
import { runFailureCopy } from "@/modules/detail/domain/run-failure";
import {
  cardAgentLabel,
  frozenNote,
  pauseTitle,
  pauseAction,
  pauseFailureCopy,
  pausedNote,
  sessionSwitcherState,
} from "@/modules/detail/domain/pause-copy";
import {
  resumeLine as buildResumeLine,
  RESUME_TARGET_ERROR,
  RESUME_TARGET_LOADING,
} from "@/modules/detail/domain/resume-target";
import { PanelMutedNotice } from "@/components/chat/PanelNotice";
import { SessionMoveNotice } from "@/modules/detail/components/SessionMoveNotice";
import { sessionNotice } from "@/modules/detail/domain/live-resume-failure";
import {
  cleanupDateLine,
  doneSessionKind,
  stopFailureCopy,
} from "@/modules/detail/domain/done-session";
import { PanelHeader } from "@/modules/detail/components/PanelHeader";
import { RunClaudeButton } from "@/modules/detail/components/RunClaudeButton";
import { ReferenceBlocks } from "@/modules/detail/components/ReferenceBlocks";
import { parkFailureCopy } from "@/modules/detail/domain/park-copy";
import { SessionFlowRow } from "@/modules/detail/components/SessionFlowRow";
import { StopSessionButton } from "@/modules/detail/components/StopSessionButton";
import {
  SessionLostSection,
  SessionNotice,
  SessionResumeControls,
} from "@/modules/detail/components/SessionLostSection";
import { SessionSwitcher } from "@/modules/detail/components/SessionSwitcher";
import { SessionToolsPopover } from "@/modules/detail/components/SessionToolsPopover";
import { StartAnotherSessionButton } from "@/modules/detail/components/StartAnotherSessionButton";
import { TerminalRegion } from "@/modules/detail/components/TerminalRegion";
import {
  SessionTabs,
  type SessionTab,
} from "@/modules/detail/components/SessionTabs";
import { reviewHeader as buildReviewHeader } from "@/modules/detail/domain/review-header";
import { heldPrItems } from "../../../../shared/pr-rows.js";
import { groupCostLine } from "@/modules/detail/domain/group-cost-line";
import {
  codexTerminal,
  resetCodexTab,
  detailTerminalDisabledReason,
  needsTerminal,
  hasSessionFlow,
  noConversationBody,
  isActiveSessionLost,
  sessionFlowLamp,
  showsParkedLamp,
  canRunInTerminal,
} from "@/modules/detail/domain/session-flow";
import { chatEvents } from "../../../../shared/chat-merge.js";
import { subagentSummary } from "../../../../shared/subagents.js";
import { showsSessionTabs } from "../../../../shared/chat-view.js";
import {
  compactChatChrome,
  panelExpanded,
  parseExpandedPreference,
} from "@/modules/detail/domain/panel-layout";
import {
  moveBoardTargets,
  showStartAnother,
} from "@/modules/detail/domain/panel-actions";
import { chatFromCardLocation } from "@/modules/detail/domain/card-chats";
import { useFocusReturn } from "@/modules/detail/hooks/use-focus-return";
import { usePanelHistory } from "@/modules/detail/hooks/use-panel-history";
import {
  useCleanupCardMutation,
  useEnsureTerminalMutation,
  useMoveCardToBoardMutation,
  useOpenEditorMutation,
  usePanelMoveCardMutation,
  useRunClaudeMutation,
  useSwitchSessionMutation,
} from "@/modules/detail/queries/detail-queries";
import { useTranscriptQuery } from "@/queries/transcript-queries";
import { CardTimelineContainer } from "./CardTimelineContainer";
import { canBeBlocked } from "../../../../shared/blocked-by.js";
import { BlockedByFieldContainer } from "./BlockedByFieldContainer";
import { LinearSectionContainer } from "./LinearSectionContainer";
import { LinkedChatsContainer } from "./LinkedChatsContainer";
import { SessionChatContainer } from "./SessionChatContainer";

function tabLamp(card: CardModel) {
  const { label, tone, pulse } = sessionFlowLamp(card);
  return { label, tone, pulse, title: `Session: ${label.toLowerCase()}` };
}

export function DetailPanelContainer() {
  const { appStore } = useRouteContext({ from: "__root__" });
  const router = useRouter();
  const leaf = useRouterState({ select: (s) => s.matches.at(-1) });
  const pathname = useLocation({ select: (l) => l.pathname });
  const routePage = routeFromMatch(leaf, pathname).page;
  const docked = false;
  const storeBoard = useAppStore(appStore, (s) => s.board);
  const splitBoard = useAppStore(appStore, (s) => s.splitBoard);
  const board = useBoardSnapshot(
    storeBoard,
    useAppStore(appStore, (s) => s.doneLimit),
  );
  const selectedCardId = useAppStore(appStore, (s) => s.selectedCardId);
  const pinned = useAppStore(appStore, (s) => s.pinned);
  const pinnedHydrating = useAppStore(appStore, (s) => s.pinnedHydrating);
  const pinFetchErrorState = useAppStore(appStore, (s) => s.pinFetchError);
  const pinFetch = useAppStore(appStore, (s) => s.pinFetch);
  const { data: accountsData } = useAccountsQuery();

  const cards = board?.cards;
  const card = selectedCardOf(cards, selectedCardId, pinned);
  const boardKey =
    splitBoard !== null && card?.boardKey === splitBoard
      ? splitBoard
      : storeBoard;
  const { data: activityEvents } = useActivityFeedQuery(boardKey, {
    refetchOnMount: false,
  });
  const inWindow = cards?.some((c) => c.id === selectedCardId) === true;
  const members =
    card == null || card.source !== "group"
      ? undefined
      : inWindow
        ? membersOf(card, cards ?? [])
        : pinned?.card.id === selectedCardId
          ? pinned.members
          : [];
  const membersActionable =
    inWindow || actionablePinnedMembers(selectedCardId, pinned);
  const pinFetchError =
    !inWindow &&
    pinFetchErrorState != null &&
    pinFetchErrorState.id === selectedCardId
      ? pinFetchErrorState.kind
      : null;
  const hydrating = pinnedHydrating && !inWindow;
  const editors = board?.editors;
  const accounts = accountsData?.accounts;
  const cardIdentifiers = identifiersOf(cards ?? []);
  const summary = useOrchestrationSummaryQuery(
    card?.boardKey ?? boardKey,
    card?.source === "group",
  );
  const onClose = appStore.closePanel;
  const onRetryPinFetch = appStore.retryPinFetch;
  const onStartRequest = (req: string | StartRequest) =>
    appStore.requestStart(req, startTarget(req, cards));
  const onCleanupRequest = appStore.openCleanup;
  const onResetRequest = appStore.openReset;
  const onSyncRequest = appStore.openSync;
  const onAskRequest = (target: CardModel) => {
    const question = askAboutQuestion({
      kind: "card",
      identifier: target.identifier,
      title: target.title,
    });
    void router.navigate({
      href: pageLocation({ page: "ask", id: question }, boardKey),
    });
  };
  const onOpenChatRequest = (target: CardModel) => {
    void router.navigate({
      href: chatFromCardLocation(
        target.id,
        target.boardKey ?? DEFAULT_BOARD_KEY,
      ),
    });
  };
  const onUnwindRequest = (id: string, to: UnwindDestination) => {
    void unwindGroup(id, to)
      .then((result) => {
        if (result.ok) {
          const archivedId = result.archived.id;
          appStore.showUndo(undoToastCopy(result.archived), async () => {
            const restored = await restoreArchived(archivedId);
            if (!restored.ok) throw new Error(restored.error);
          });
          appStore.deselect(archivedId);
          return;
        }
        appStore.notice(result.error);
      })
      .catch((err: unknown) => {
        console.error("unwindGroup failed", err);
        appStore.notice("Couldn't unwind this group.");
      });
  };

  const fetchedGen = useRef(0);
  useEffect(() => {
    if (pinFetch == null || pinFetch.gen === fetchedGen.current) return;
    fetchedGen.current = pinFetch.gen;
    const { id, gen } = pinFetch;
    getCard(id)
      .then((fetched) => appStore.pinFetched(gen, fetched))
      .catch(() => appStore.pinFetchFailed(gen));
  }, [pinFetch, appStore]);

  const open = card != null;

  const selectedBoardRef = useRef(storeBoard);
  const splitBoardRef = useRef(splitBoard);
  const routePageRef = useRef(routePage);
  useEffect(() => {
    selectedBoardRef.current = storeBoard;
    splitBoardRef.current = splitBoard;
    routePageRef.current = routePage;
  });
  const cardId = card?.id;
  const cardBoard = card?.boardKey;
  useEffect(() => {
    if (cardId === undefined) return;
    const target = cardBoardSwitch(
      cardBoard,
      selectedBoardRef.current,
      splitBoardRef.current,
    );
    if (target === null) return;
    void router.navigate({
      ...boardSwitchTarget(routePageRef.current, target),
      replace: true,
    });
  }, [cardId, cardBoard, router]);

  const [detailsExpanded, setDetailsExpanded] = useState(false);
  const [expandPreference, setExpandPreference] = useLocalStorage(
    "dsp.panel.expanded",
    parseExpandedPreference,
  );
  const [sessionTab, setSessionTab] = useState<SessionTab>("chat");

  const isCarousel = useMediaQuery(CAROUSEL_QUERY);
  const isNarrowViewport = useMediaQuery("(max-width: 520px)");
  const takeover = !docked && isCarousel;
  const narrowPanel = (docked || takeover) && isNarrowViewport;
  const requestClose = usePanelHistory(open && takeover, onClose);
  useFocusReturn(open);

  const { mutateAsync: ensureTerminal } = useEnsureTerminalMutation();
  const { mutateAsync: runClaude } = useRunClaudeMutation();
  const { mutateAsync: switchSession } = useSwitchSessionMutation();
  const { mutateAsync: openEditor } = useOpenEditorMutation();
  const { mutateAsync: moveCard } = usePanelMoveCardMutation();
  const { mutateAsync: cleanupCard } = useCleanupCardMutation();
  const { mutateAsync: startCard } = useStartCardMutation();
  const { mutateAsync: resumeCard } = useResumeCardMutation();
  const stop = useStopSessionMutation();
  const park = useParkSessionMutation();
  const resumeParked = useResumeParkedSessionMutation();
  const [hasDraft, setHasDraft] = useState(false);
  const requestSessionChange = (id: string, action: "park" | "resume") => {
    if (action === "park" && hasDraft) {
      toast.error(PARK_REFUSALS.draft);
      return;
    }
    const mutation = action === "park" ? park : resumeParked;
    void mutation.mutateAsync({ id }).then((result) => {
      if (!result.ok)
        toast.error(parkFailureCopy(result, action), {
          classNames: { title: "whitespace-normal wrap-anywhere" },
        });
    });
  };
  const pause = usePauseCardMutation();
  const unpause = useUnpauseCardMutation();
  const runPauseChange = (change: Promise<ResumeResult>) => {
    void change.then((result) => {
      if (!result.ok) toast.error(pauseFailureCopy(result));
    });
  };
  const accountMove = useSessionAccountMove();
  const { data: boardList } = useBoardListQuery();
  const moveToBoard = useMoveCardToBoardMutation();

  const [prevCardId, setPrevCardId] = useState<string | null>(card?.id ?? null);
  if ((card?.id ?? null) !== prevCardId) {
    setPrevCardId(card?.id ?? null);
    if (card) {
      setDetailsExpanded(false);
      setSessionTab("chat");
    }
  }

  const [shown, setShown] = useState<CardModel | null>(card);
  useEffect(() => {
    if (card) {
      setShown(card);
      return;
    }
    const t = setTimeout(() => setShown(null), 200);
    return () => clearTimeout(t);
  }, [card]);

  const stampable = card != null && (!!card.tmuxSession || isStreamCard(card));
  useEffect(() => {
    if (!card?.id || !stampable) return;
    const id = card.id;
    stampLastOpened(id);
    return () => {
      stampLastOpened(id);
      window.setTimeout(() => stampLastOpened(id), 5000);
    };
  }, [card?.id, stampable]);

  const spawnedForRef = useRef<string | null>(null);
  useEffect(() => {
    if (!card) {
      spawnedForRef.current = null;
      return;
    }
    if (card.ttydPort != null) {
      spawnedForRef.current = null;
      return;
    }
    const spawnKey = `${card.id}:${card.activeSessionId ?? ""}`;
    if (
      card.tmuxSession &&
      !isParked(card) &&
      !card.sessionLost &&
      card.terminalError == null &&
      spawnedForRef.current !== spawnKey
    ) {
      spawnedForRef.current = spawnKey;
      ensureTerminal(card.id).catch((err: unknown) => {
        console.error(err);
        if (spawnedForRef.current === spawnKey) spawnedForRef.current = null;
      });
    }
  }, [card, ensureTerminal]);

  const c = shown;
  const resuming =
    c?.statusReason === RESUMING_TEXT ||
    (resumeParked.isPending && resumeParked.variables.id === c?.id);
  const sessionAccount = sessionAccountView({
    sessionId: c?.activeSessionId,
    accountId: c?.claudeAccountId,
    pendingAccountId: c?.pendingClaudeAccountId,
    accounts,
    sessions: accountsData?.sessions,
  });
  const accountKey = c == null ? null : (c.activeSessionId ?? c.id);
  const moveSessionAccount = (
    kind: "restart" | "continue",
    accountId: string,
    movedText: string,
  ) => {
    if (c == null || accountKey == null) return;
    accountMove.move(
      accountKey,
      kind,
      { cardId: c.id, accountId, sessionId: c.activeSessionId },
      movedText,
    );
  };

  const moveBoards =
    c == null
      ? []
      : moveBoardTargets(
          boardList?.boards ?? [],
          c.boardKey ?? DEFAULT_BOARD_KEY,
        );
  const onMoveBoard = (id: string, target: BoardKey) => {
    const from = c?.boardKey ?? DEFAULT_BOARD_KEY;
    const name = moveBoards.find((b) => b.key === target)?.name ?? target;
    void moveToBoard
      .mutateAsync({ id, from, board: target })
      .then((result) => {
        if (!result.ok) {
          toast.error(result.error);
          return;
        }
        const moved = result.data.card;
        appStore.selectCard(moved.id, {
          card: moved,
          kind: "hydrated",
          members: [],
        });
        toast.success(`Moved to ${name} as ${moved.identifier}.`);
      })
      .catch((err: unknown) => {
        console.error("moveCardToBoard failed", err);
        toast.error("Could not move this card. Try again.");
      });
  };

  const missingConversation = c != null && parkedWithoutConversation(c);
  const canStart = missingConversation && canStartAnotherSession(c);
  const showAnother = c != null && showStartAnother(c);

  const items = useItems(board);
  const reviewHeader =
    c == null
      ? null
      : buildReviewHeader(c, [...items, ...heldPrItems(board?.items ?? [])]);

  const hasLiveSession = c != null && liveSessionOf(c);
  const clearContext = useClearContext({
    owner: c?.id ?? "",
    cardOf: () => c ?? null,
    shown: hasLiveSession,
  });
  const sharedTerminal = c != null && codexTerminal(c);
  const terminalOpen = !!(c?.tmuxSession && !c.sessionLost);
  const note = c != null ? pausedNote(c) : null;
  const frozen = c != null ? frozenNote(c) : null;

  const activeSessionLost =
    c != null && c.groupId == null && !isParked(c) && isActiveSessionLost(c);
  const resumeTarget = useResumeTargetQuery(c?.id ?? "", activeSessionLost);
  const resumeLine =
    !activeSessionLost || !c?.workspacePath
      ? undefined
      : resumeTarget.isError
        ? { text: RESUME_TARGET_ERROR }
        : resumeTarget.data
          ? buildResumeLine(resumeTarget.data, resumeTarget.dataUpdatedAt)
          : { text: RESUME_TARGET_LOADING };

  const showSessionTabs = c ? showsSessionTabs(c) : false;
  const selectTab = (tab: SessionTab) => {
    setSessionTab(tab);
    if (c && sharedTerminal && needsTerminal(c, tab))
      void ensureTerminal(c.id).catch(console.error);
  };
  const openTerminal = () => selectTab("terminal");
  const target = c?.terminalMove;
  const terminalMove = useTerminalMove(
    target && c?.activeSessionId
      ? {
          cardId: c.id,
          sessionId: c.activeSessionId,
          accountId: target.accountId,
        }
      : null,
    openTerminal,
  );
  const notice = c
    ? sessionNotice(
        c,
        accounts?.find((account) => account.id === target?.accountId)
          ?.displayName || "the selected account",
        !showSessionTabs || sessionTab === "terminal",
      )
    : null;
  const moveNotice = notice && (
    <SessionMoveNotice
      key="failure"
      notice={notice}
      pending={terminalMove.pending}
      error={terminalMove.error}
      onMove={terminalMove.start}
      onOpen={openTerminal}
    />
  );
  const chatFocus = hasLiveSession || showSessionTabs;
  const fullscreen = panelExpanded({
    preference: expandPreference,
    chatFocus,
    docked,
    takeover,
  });
  const compactChrome = compactChatChrome({
    showSessionTabs,
    ready: !hydrating && pinFetchError == null,
  });
  const transcriptPages = useTranscriptQuery(
    c?.id ?? "",
    showSessionTabs ? c?.activeSessionId : undefined,
  ).data?.pages;
  const subagents = useMemo(
    () =>
      transcriptPages === undefined
        ? null
        : subagentSummary(chatEvents(transcriptPages), hasLiveSession),
    [transcriptPages, hasLiveSession],
  );

  if (!chatFocus && detailsExpanded) {
    setDetailsExpanded(false);
  }
  const forkOpen = terminalOpen && c != null && isStreamCard(c);
  const [prevForkOpen, setPrevForkOpen] = useState(forkOpen);
  if (forkOpen !== prevForkOpen) {
    setPrevForkOpen(forkOpen);
    if (forkOpen) setSessionTab("terminal");
  }
  const codexSessionId = sharedTerminal ? c?.activeSessionId : undefined;
  const viewReady = sharedTerminal && c?.ttydPort != null;
  const [previousView, setPreviousView] = useState({
    id: codexSessionId,
    ready: viewReady,
  });
  if (codexSessionId !== previousView.id || viewReady !== previousView.ready) {
    setPreviousView({ id: codexSessionId, ready: viewReady });
    if (c && resetCodexTab(c, previousView)) setSessionTab("chat");
  }
  if (!terminalOpen && !sharedTerminal && sessionTab === "terminal") {
    setSessionTab("chat");
  }

  const accountActionable =
    sessionAccount != null &&
    (sessionAccount.stale ||
      sessionAccount.continueAction !== undefined ||
      sessionAccount.pendingNote !== undefined ||
      (accountKey != null && accountMove.notes[accountKey] !== undefined) ||
      (accounts?.length ?? 0) > 1);
  const accountGroup =
    sessionAccount != null && accountActionable ? (
      <PanelAccountRow
        name={sessionAccount.name}
        stale={sessionAccount.stale}
        continueAction={sessionAccount.continueAction}
        pendingNote={sessionAccount.pendingNote}
        pending={
          accountMove.pending?.key === accountKey
            ? accountMove.pending.kind
            : null
        }
        busy={accountMove.pending !== null}
        note={accountKey == null ? undefined : accountMove.notes[accountKey]}
        onRestart={() =>
          moveSessionAccount("restart", sessionAccount.accountId, "Restarted")
        }
        onContinue={() => {
          if (accountsData == null) return;
          moveSessionAccount(
            "continue",
            accountsData.activeId,
            `Moved to ${accountName(accountsData.accounts, accountsData.activeId)}`,
          );
        }}
      />
    ) : undefined;
  const switcherState = c != null ? sessionSwitcherState(c) : null;
  const showRunClaude =
    terminalOpen &&
    !hydrating &&
    pinFetchError == null &&
    c != null &&
    canRunInTerminal(c);
  const switcher =
    c != null && switcherState != null ? (
      <SessionSwitcher
        blockedTitle={switcherState.blockedTitle}
        card={c}
        onSwitch={(cardId, sessionId) => {
          switchSession({ cardId, sessionId }).catch(console.error);
        }}
      />
    ) : null;
  const doneSession = c != null ? doneSessionKind(c) : null;
  const showStop =
    c != null &&
    doneSession === "running" &&
    !hydrating &&
    pinFetchError == null;
  const pauseKind = c != null ? pauseAction(c) : null;
  const pausePending =
    c != null &&
    ((pause.isPending && pause.variables?.id === c.id) ||
      (unpause.isPending && unpause.variables?.id === c.id));
  const resumeLoopButton =
    c == null || pauseKind !== "resume" ? null : (
      <Button
        variant="primary"
        size="sm"
        disabled={pausePending}
        onClick={() => runPauseChange(unpause.mutateAsync({ id: c.id }))}
        title="Continue the paused loop"
      >
        <Play aria-hidden="true" />
        Resume loop
      </Button>
    );
  const loopControl =
    c == null || pauseKind == null ? null : pauseKind === "pause" ? (
      <Button
        variant="secondary"
        size={narrowPanel ? "icon-sm" : "sm"}
        disabled={pausePending}
        onClick={() => runPauseChange(pause.mutateAsync({ id: c.id }))}
        aria-label={narrowPanel ? "Pause" : undefined}
        title={pauseTitle(c)}
      >
        <Pause aria-hidden="true" />
        {!narrowPanel && "Pause"}
      </Button>
    ) : showSessionTabs ? null : (
      resumeLoopButton
    );
  const sessionControls =
    loopControl != null || showAnother || showRunClaude || showStop ? (
      <>
        {loopControl}
        {showAnother && (
          <StartAnotherSessionButton
            card={c}
            onStartRequest={onStartRequest}
            narrowPanel
          />
        )}
        {showRunClaude && (
          <RunClaudeButton
            card={c}
            iconOnly={narrowPanel}
            onRunClaude={(id) => {
              void runClaude(id).catch((err: unknown) => {
                toast.error(runFailureCopy(err, cardAgentLabel(c)));
              });
            }}
          />
        )}
        {showStop && (
          <StopSessionButton
            pending={stop.isPending && stop.variables?.id === c.id}
            onStop={() => {
              void stop.mutateAsync({ id: c.id }).then((result) => {
                if (!result.ok) toast.error(stopFailureCopy(result));
              });
            }}
          />
        )}
      </>
    ) : null;
  const lostControls =
    activeSessionLost && c != null ? (
      <SessionResumeControls
        card={c}
        resume={(id) => resumeCard({ id })}
        stopped={doneSession === "stopped"}
        onRestart={(lost) => {
          if (lost.workspace) {
            startCard({
              id: lost.id,
              extraDirection: lost.extraDirection ?? "",
            })
              .then((result) => {
                if (!result.ok) toast.error(startRefusalText(result));
              })
              .catch(console.error);
          } else {
            onStartRequest?.(lost.id);
          }
        }}
      />
    ) : null;

  const lostNotice = (extra?: ReactNode) =>
    missingConversation ? (
      <SessionNotice
        key="no-conversation"
        icon={Unplug}
        className="[&>svg]:text-(--status-waiting)"
        title="No saved conversation"
        action={
          <>
            {canStart && (
              <StartAnotherSessionButton
                card={c}
                onStartRequest={onStartRequest}
                narrowPanel={false}
              />
            )}
            {extra}
          </>
        }
      >
        <span>{noConversationBody(c, canStart)}</span>
      </SessionNotice>
    ) : activeSessionLost && c != null ? (
      <SessionLostSection
        canResume={Boolean(c.workspacePath)}
        resumeLine={resumeLine}
        stopped={doneSession === "stopped"}
        cleanupLine={cleanupDateLine(c)}
      >
        {lostControls}
        {extra}
      </SessionLostSection>
    ) : null;
  const pausedNotice = note !== null && (
    <div key="paused" data-testid="paused-note">
      <SessionNotice
        icon={Pause}
        className="[&>svg]:text-(--status-idle)"
        title="Paused"
        action={resumeLoopButton}
      >
        {note}
      </SessionNotice>
    </div>
  );
  const stateNotes = [
    frozen !== null && (
      <div key="frozen" data-testid="frozen-note">
        <SessionNotice
          icon={Snowflake}
          className="[&>svg]:text-(--status-waiting)"
          title="Frozen"
        >
          {frozen}
        </SessionNotice>
      </div>
    ),
    moveNotice,
  ].filter(Boolean);
  const composerNotices = [pausedNotice, lostNotice()].filter(Boolean);
  const subagentStatus =
    subagents == null || subagents.label == null ? null : (
      <span
        role="status"
        className="inline-flex shrink-0 items-center gap-(--space-xs) text-xs text-muted-foreground"
      >
        <Bot aria-hidden="true" className="size-3.5" />
        {subagents.label}
      </span>
    );

  const tabRowLamp =
    c != null &&
    !showsParkedLamp(c) &&
    !c.paused &&
    sessionTab === "terminal" &&
    hasSessionFlow(c) ? (
      <SessionLamp {...tabLamp(c)} />
    ) : null;
  const toolCount = [
    subagentStatus,
    switcher,
    accountGroup,
    loopControl,
    showAnother,
    showRunClaude,
    showStop,
  ].filter(Boolean).length;
  const sessionTools = (
    <>
      {subagentStatus}
      {switcher}
      {accountGroup}
      {sessionControls}
    </>
  );
  const sessionToolbar =
    !fullscreen && toolCount > 2 ? (
      <SessionToolsPopover label={tabRowLamp ?? "Session"}>
        {sessionTools}
      </SessionToolsPopover>
    ) : (
      <>
        {tabRowLamp}
        {sessionTools}
      </>
    );

  const referenceColumn = (
    <>
      <ReferenceBlocks
        card={c}
        members={members}
        membersActionable={membersActionable}
        statusInNotice={notice !== null}
        reviewVerdict={reviewHeader?.verdict}
        onRetryCleanup={(id) => {
          cleanupCard(id).catch(console.error);
        }}
        onRetryStart={(card) => {
          if (
            !card.startError?.provider &&
            retryStartAction(card) === "dialog"
          ) {
            onStartRequest({ cardId: card.id, newSession: true });
            return;
          }
          startCard({
            id: card.id,
            extraDirection: card.extraDirection ?? "",
            newSession: card.startError?.newSession === true,
            provider: card.startError?.provider,
          })
            .then((result) => {
              if (!result.ok) toast.error(startRefusalText(result));
            })
            .catch(console.error);
        }}
      />
      {c != null && canBeBlocked(c) && (
        <BlockedByFieldContainer key={c.id} card={c} cards={cards ?? []} />
      )}
      {c != null && (c.source ?? "linear") === "linear" && (
        <LinearSectionContainer key={c.id} card={c} />
      )}
      {c && <LinkedChatsContainer key={c.id} cardId={c.id} />}
      {c && (
        <CardTimelineContainer
          board={c.boardKey ?? DEFAULT_BOARD_KEY}
          cardId={c.id}
          events={activityEvents ?? []}
          identifiers={cardIdentifiers}
        />
      )}
    </>
  );
  return (
    <SidePanel
      placement="overlay"
      title="Ticket detail"
      handleLabel="Resize panel"
      storageKey="dsp.panel.width"
      open={open}
      docked={docked}
      expanded={fullscreen}
      sheet={takeover}
      onClose={takeover ? requestClose : onClose}
      panel={
        <>
          {docked && c == null ? (
            <PanelEmptyState />
          ) : (
            <>
              <PanelHeader
                card={c}
                editors={editors}
                chatFocus={chatFocus}
                detailsExpanded={detailsExpanded}
                onToggleDetails={() => setDetailsExpanded((v) => !v)}
                fullscreen={fullscreen}
                onToggleFullscreen={() => setExpandPreference(!fullscreen)}
                onClose={requestClose}
                docked={docked}
                takeover={takeover}
                narrowPanel={narrowPanel}
                onOpenEditor={(id, editor) => {
                  openEditor({ id, editor }).catch(console.error);
                }}
                onMove={(id, column) => {
                  moveCard({ id, column }).catch(console.error);
                }}
                onStartRequest={onStartRequest}
                onCleanupRequest={onCleanupRequest}
                onUnwindRequest={onUnwindRequest}
                onResetRequest={onResetRequest}
                onSyncRequest={onSyncRequest}
                onAskRequest={onAskRequest}
                parking={park.isPending && park.variables.id === c?.id}
                onPark={
                  !hydrating && c
                    ? () => requestSessionChange(c.id, "park")
                    : undefined
                }
                resuming={resuming}
                onResumeParked={
                  !hydrating && c
                    ? () => requestSessionChange(c.id, "resume")
                    : undefined
                }
                onOpenChatRequest={hydrating ? undefined : onOpenChatRequest}
                moveBoards={moveBoards}
                onMoveBoard={hydrating ? undefined : onMoveBoard}
                reviewHeader={reviewHeader}
                clear={hasLiveSession ? clearContext : null}
                costLine={groupCostLine(c, summary.data?.groups ?? [])}
              />

              {compactChrome ? null : (activeSessionLost ||
                  missingConversation) &&
                !hydrating &&
                pinFetchError == null ? (
                <div className="border-b border-border px-(--space-lg) py-(--space-sm)">
                  {lostNotice(
                    <>
                      {switcher}
                      {accountGroup}
                      {sessionControls}
                    </>,
                  )}
                </div>
              ) : c != null && hasSessionFlow(c) && c.startError == null ? (
                <SessionFlowRow
                  card={c}
                  switcher={switcher}
                  account={accountGroup}
                >
                  {sessionControls}
                </SessionFlowRow>
              ) : (
                (switcher != null ||
                  sessionControls != null ||
                  accountGroup != null) && (
                  <PanelRow>
                    {switcher}
                    {accountGroup}
                    {sessionControls}
                  </PanelRow>
                )
              )}

              <PanelBody>
                {hydrating ? (
                  <PanelLoading />
                ) : pinFetchError != null ? (
                  <PanelLoadError
                    kind={pinFetchError}
                    onRetry={onRetryPinFetch}
                  />
                ) : (
                  <>
                    {chatFocus ? (
                      detailsExpanded && (
                        <PanelReference capped grow={false}>
                          {referenceColumn}
                        </PanelReference>
                      )
                    ) : (
                      <PanelReference capped={false} grow={!c?.tmuxSession}>
                        {referenceColumn}
                      </PanelReference>
                    )}

                    {!showSessionTabs && note !== null && (
                      <div
                        data-testid="paused-note"
                        className="mx-(--space-lg) mb-(--space-lg)"
                      >
                        <PanelMutedNotice label="Paused">
                          {note}
                        </PanelMutedNotice>
                      </div>
                    )}

                    {!showSessionTabs && frozen !== null && (
                      <div
                        data-testid="frozen-note"
                        className="mx-(--space-lg) mb-(--space-lg)"
                      >
                        <PanelMutedNotice label="Frozen">
                          {frozen}
                        </PanelMutedNotice>
                      </div>
                    )}

                    {!showSessionTabs && moveNotice && (
                      <div className="mx-(--space-lg) mb-(--space-lg)">
                        {moveNotice}
                      </div>
                    )}

                    {!showSessionTabs && terminalOpen && c && (
                      <TerminalRegion
                        card={c}
                        onReconnect={(id) => {
                          ensureTerminal(id).catch(console.error);
                        }}
                      />
                    )}

                    {showSessionTabs && c && (
                      <SessionTabs
                        value={sessionTab}
                        onValueChange={selectTab}
                        terminalDisabledReason={detailTerminalDisabledReason(c)}
                        toolbar={compactChrome ? sessionToolbar : null}
                        chat={
                          <SessionChatContainer
                            key={c.id}
                            card={c}
                            resuming={resuming}
                            onDraftChange={setHasDraft}
                            active={sessionTab === "chat"}
                            onOpenTerminal={openTerminal}
                            notice={
                              sessionTab === "chat" &&
                              composerNotices.length > 0
                                ? composerNotices
                                : null
                            }
                            notes={
                              sessionTab === "chat" && stateNotes.length > 0
                                ? stateNotes
                                : null
                            }
                          />
                        }
                        terminal={
                          (terminalOpen || sharedTerminal) && (
                            <>
                              <TerminalRegion
                                card={c}
                                onReconnect={(id) => {
                                  ensureTerminal(id).catch(console.error);
                                }}
                              />
                              {sessionTab === "terminal" &&
                                (pausedNotice ||
                                  missingConversation ||
                                  stateNotes.length > 0) && (
                                  <div className="flex flex-col gap-(--space-sm) px-(--space-lg) pb-(--space-md)">
                                    {pausedNotice}
                                    {missingConversation && lostNotice()}
                                    {stateNotes}
                                  </div>
                                )}
                            </>
                          )
                        }
                      />
                    )}
                  </>
                )}
              </PanelBody>
            </>
          )}
        </>
      }
    />
  );
}
