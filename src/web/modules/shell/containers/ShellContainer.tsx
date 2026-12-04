import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import {
  useLocation,
  useRouteContext,
  useRouter,
  useRouterState,
  useSearch,
} from "@tanstack/react-router";
import { toast } from "sonner";
import {
  boardSearch,
  boardSwitchTarget,
  staleCountsLabel,
} from "../../../../shared/board-select.js";
import { buildAttentionQueue } from "../../../../shared/attention-queue.js";
import { createdBoardText } from "../../../../shared/board-create.js";
import { DEFAULT_BOARD_KEY } from "../../../../shared/board-key.js";
import {
  firstOtherBoard,
  splitLayout,
} from "../../../../shared/board-split.js";
import { inboxFeed, isListedError } from "../../../../shared/feed-items.js";
import { nowMs } from "../../../../shared/format-age.js";
import { inboxWaitingCount } from "../../../../shared/inbox-count.js";
import { syncSources } from "../../../../shared/item-actions.js";
import { isTicketCard } from "../../../../shared/linear-state.js";
import {
  pinFromBoard,
  selectedCardOf,
} from "../../../../shared/pinned-card.js";
import { buildPrRows } from "../../../../shared/pr-rows.js";
import {
  pageLocation,
  routeFromMatch,
  type Page,
  type Route,
} from "../../../../shared/route.js";
import {
  BOARD_SHORTCUTS,
  GLOBAL_SHORTCUTS,
  INBOX_SHORTCUTS,
  bindShortcuts,
} from "../../../../shared/shortcuts.js";
import { hideDisabledSlack } from "../../../../shared/hide-disabled-slack.js";
import { slackRows } from "../../../../shared/slack-rows.js";
import { startTarget } from "../../../../shared/start-request.js";
import type { BoardKey, BoardSnapshot } from "../../../../shared/types.js";
import { BootScreen } from "@/components/BootScreen";
import { PageErrorBoundary } from "@/components/PageErrorBoundary";
import { useThemeState } from "@/components/ThemeProvider";
import {
  closeOverlay,
  openOverlay,
} from "@/components/ui/hooks/overlay-return";
import { useAppStore } from "@/components/ui/hooks/use-app-store";
import { useItems } from "@/components/ui/hooks/use-items";
import { useShortcuts } from "@/components/ui/hooks/use-shortcuts";
import { SidebarProvider } from "@/components/ui/sidebar";
import { Toaster } from "@/components/ui/sonner";
import { CheatSheet } from "@/modules/shell/components/CheatSheet";
import { ShellFrame } from "@/modules/shell/components/ShellFrame";
import {
  dashboardItems,
  switcherItems,
} from "@/modules/shell/domain/board-switcher";
import { boardPageTitle } from "@/modules/shell/domain/board-title";
import { BOARDS_GROUP, buildCommands } from "@/modules/shell/domain/commands";
import { runningLoopKey } from "@/modules/shell/domain/running-loop-key";
import { sidebarOrchestrator } from "@/modules/shell/domain/sidebar-orchestrator";
import {
  NAV_ITEMS,
  sidebarNavItems,
  visibleNavItems,
} from "../../../../shared/nav-items.js";
import { sidebarOpen } from "@/modules/shell/domain/nav-open";
import { useNavPreference } from "@/modules/shell/hooks/use-nav-preference";
import { useTransitionNotifications } from "@/modules/shell/hooks/use-transition-notifications";
import { useUndoToast } from "@/modules/shell/hooks/use-undo-toast";
import { useViewportNav } from "@/modules/shell/hooks/use-viewport-nav";
import { CommandPaletteContainer } from "@/modules/shell/containers/CommandPaletteContainer";
import { UpdateBannerContainer } from "@/modules/shell/containers/UpdateBannerContainer";
import { useOpenDecisionsQuery } from "@/queries/attention-actions-queries";
import { useCreateBoardMutation } from "@/queries/board-create-queries";
import {
  useBoardCountsQuery,
  useBoardListQuery,
  useRefreshCountsOnLoopChange,
} from "@/queries/board-list-queries";
import { actionApi } from "@/queries/action-services";
import {
  latestBoard,
  useBoardLiveUpdates,
  useBoardSnapshotQuery,
} from "@/queries/board-snapshot-queries";
import { moveCard } from "@/queries/cards-api";
import { useStartOrchestratorMutation } from "@/queries/orchestrator-start-queries";
import { refreshPushSubscription } from "@/queries/push-api";

export interface ShellContainerProps {
  headerViews: Partial<Record<Page, ComponentType>>;
  accountSlot: ReactNode;
  content: ReactNode;
  detail: ReactNode;
  children?: ReactNode;
}

const TOAST_OFFSET = {
  top: "var(--space-xl)",
  right: "var(--space-xl)",
  left: "var(--space-xl)",
  bottom: "calc(var(--space-xl) + var(--bottom-bar-height, 0px))",
};

const SHORTCUT_GROUPS_AFTER_GLOBAL = [
  { title: "Board", rows: BOARD_SHORTCUTS },
  { title: "Inbox", rows: INBOX_SHORTCUTS },
];

const PANEL_FREE_PAGES: ReadonlySet<Page> = new Set([
  "settings",
  "accounts",
  "playbooks",
  "vault",
  "archive",
  "ask",
  "flow",
  "boards",
  "board-settings",
]);

const PAGE_TITLES: Record<Page, string> = {
  board: "Board",
  inbox: "Inbox",
  tickets: "Tickets",
  settings: "Settings",
  accounts: "Accounts and Usage",
  playbooks: "Playbooks",
  vault: "Vault",
  archive: "Archive",
  "pull-requests": "Pull Requests",
  errors: "Errors",
  today: "Today",
  slack: "Slack",
  meetings: "Meetings",
  calendar: "Calendar",
  workspaces: "Workspaces",
  ask: "Ask",
  flow: "Flow",
  boards: "Boards",
  dashboard: "Dashboard",
  orchestrator: "Orchestrator",
  "board-settings": "Board settings",
};

function useCommittedRoute(): Route {
  const leaf = useRouterState({ select: (s) => s.matches.at(-1) });
  const pathname = useLocation({ select: (l) => l.pathname });
  return routeFromMatch(leaf, pathname);
}

export function ShellContainer({
  headerViews,
  accountSlot,
  content,
  detail,
  children,
}: ShellContainerProps) {
  const { appStore } = useRouteContext({ from: "__root__" });
  const router = useRouter();
  const route = useCommittedRoute();
  const routePage = route.page;
  const { theme } = useThemeState();
  const { preference, setPreference } = useNavPreference();
  const { carousel } = useViewportNav();
  const boardKey = useAppStore(appStore, (s) => s.board);
  const doneLimit = useAppStore(appStore, (s) => s.doneLimit);
  const soundEnabled = useAppStore(appStore, (s) => s.soundEnabled);
  const setupWizardOpen = useAppStore(appStore, (s) => s.setupWizard != null);
  const selectedCardId = useAppStore(appStore, (s) => s.selectedCardId);
  const pinned = useAppStore(appStore, (s) => s.pinned);
  const decisions = useOpenDecisionsQuery(boardKey);
  const list = useBoardListQuery();
  const boardList = list.data;
  const listFailed =
    list.isError || (boardList === undefined && list.errorUpdateCount > 0);
  const counts = useBoardCountsQuery(boardList !== undefined);
  const boardItems =
    boardList !== undefined
      ? switcherItems(boardList.boards, counts.data?.counts, boardKey)
      : null;
  const dashboardRows =
    boardList !== undefined
      ? dashboardItems(boardList.boards, counts.data?.counts, {
          page: routePage,
          board: boardKey,
        })
      : null;
  const boardHasMain =
    dashboardRows?.some((row) => row.key === boardKey) ?? false;
  const boardName =
    boardItems !== null && boardItems.length > 1
      ? (boardItems.find((item) => item.selected)?.name ?? null)
      : null;
  const pageSearch = useSearch({ from: "/boards/$key/", shouldThrow: false });
  const splitEnabled = pageSearch !== undefined && !carousel;
  const primaryBoard = (route.board ?? boardKey) as BoardKey;
  const splitOpen =
    splitEnabled &&
    splitLayout({
      primary: primaryBoard,
      split: pageSearch.split,
      dir: pageSearch.dir,
      wide: true,
      boards: boardList?.boards,
    }).mode === "split";
  const splitOther = splitEnabled
    ? firstOtherBoard(primaryBoard, boardList?.boards)
    : null;
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteGroup, setPaletteGroup] = useState<string | undefined>();
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);

  const navigate = useCallback(
    (page: Page, id?: string, options?: { replace?: boolean }) => {
      void router.navigate({
        href: pageLocation({ page, id }, boardKey),
        replace: options?.replace,
      });
    },
    [router, boardKey],
  );

  const openBoard = useCallback(
    (key: BoardKey) => {
      void router.navigate({ href: pageLocation({ page: "board" }, key) });
    },
    [router],
  );

  const openDashboard = useCallback(
    (key: BoardKey) => {
      void router.navigate({ href: pageLocation({ page: "dashboard" }, key) });
    },
    [router],
  );

  const openCreateBoard = useCallback(() => {
    void router.navigate({
      to: "/boards",
      search: { dialog: "new", ...boardSearch(boardKey) },
    });
  }, [router, boardKey]);

  const switchBoard = useCallback(
    (key: BoardKey) => {
      void router.navigate(boardSwitchTarget(routePage, key));
    },
    [router, routePage],
  );

  const createBoardMutation = useCreateBoardMutation();
  const createBoard = async (name: string) => {
    const result = await createBoardMutation.mutateAsync({ name });
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    toast.success(createdBoardText(result.board));
    closeOverlay(appStore, () => setPaletteOpen(false), true);
    openBoard(result.board.key);
  };

  const boardRecord = boardList?.boards.find((b) => b.key === boardKey) ?? null;
  const startMutation = useStartOrchestratorMutation();
  const startOrchestrator = async () => {
    if (startMutation.isPending) return;
    const key = boardKey;
    const result = await startMutation.mutateAsync({
      board: key,
      hasMainRecord: orchestrator?.hasMain ?? false,
    });
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    toast.success("Orchestrator started.");
    if (appStore.getState().board === key) navigate("orchestrator");
  };

  const [liveBoard, setLiveBoard] = useState<BoardSnapshot | null>(null);
  const { connection } = useBoardLiveUpdates(boardKey, doneLimit, {
    onTunnelState: appStore.setTunnelState,
    onBoardUpdate: (snapshot, fresh) => {
      appStore.boardUpdated(snapshot.cards);
      if (fresh) setLiveBoard(snapshot);
    },
  });
  useEffect(() => {
    appStore.setConnection(connection);
  }, [appStore, connection]);
  const boardQuery = useBoardSnapshotQuery(boardKey, doneLimit);
  const [lastBoard, setLastBoard] = useState<BoardSnapshot | null>(null);
  const current = latestBoard(boardQuery.data, lastBoard, boardKey);
  if (current !== null && current !== lastBoard) setLastBoard(current);
  const board = current ?? lastBoard;
  useRefreshCountsOnLoopChange(
    board?.boardKey ?? DEFAULT_BOARD_KEY,
    board === null ? null : runningLoopKey(board.cards),
  );

  const { refetch: refetchBoard } = boardQuery;
  const boardLoadError =
    boardQuery.data === undefined && boardQuery.fetchStatus === "idle"
      ? boardQuery.error
      : null;
  const neverLoaded = board === null;
  const hasBoardData = boardQuery.data !== undefined;
  const toastedBoard = useRef<BoardKey | null>(null);
  useEffect(() => {
    if (hasBoardData) toastedBoard.current = null;
  }, [hasBoardData]);
  useEffect(() => {
    if (boardLoadError === null || toastedBoard.current === boardKey) return;
    toastedBoard.current = boardKey;
    if (neverLoaded && boardKey !== DEFAULT_BOARD_KEY) {
      const failed = boardKey;
      toast(`Board ${failed} could not be loaded.`, {
        action: { label: "Retry", onClick: () => switchBoard(failed) },
      });
      void router.navigate({
        ...boardSwitchTarget(routePage, DEFAULT_BOARD_KEY),
        replace: true,
      });
      return;
    }
    toast(`Board ${boardKey} could not be loaded.`, {
      action: { label: "Retry", onClick: () => void refetchBoard() },
    });
  }, [
    boardLoadError,
    boardKey,
    refetchBoard,
    neverLoaded,
    router,
    routePage,
    switchBoard,
  ]);

  const selectCard = (id: string | null) =>
    appStore.selectCard(id, pinFromBoard(id, board?.cards ?? []));

  useTransitionNotifications(
    liveBoard,
    connection,
    appStore.openPushCard,
    soundEnabled,
  );
  useUndoToast(appStore);

  useEffect(() => {
    void refreshPushSubscription();
  }, []);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    function onMessage(event: MessageEvent) {
      const data: unknown = event.data;
      if (typeof data !== "object" || data === null) return;
      const { type, cardId } = data as { type?: unknown; cardId?: unknown };
      if (type !== "dsp-open-card" || typeof cardId !== "string") return;
      appStore.openPushCard(cardId);
    }
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () =>
      navigator.serviceWorker.removeEventListener("message", onMessage);
  }, [appStore]);

  const pageRef = useRef<Page | null>(null);
  useLayoutEffect(() => {
    const previous = pageRef.current;
    pageRef.current = route.page;
    if (PANEL_FREE_PAGES.has(route.page)) appStore.closePanel();
    if (previous === null || previous === route.page) return;
    appStore.pageChanged(route.page);
    document.querySelector<HTMLElement>("header h1")?.focus();
  }, [route.page, appStore]);

  const items = useItems(board);
  const enabledSources = board?.enabledSources;
  const inboxItems = useMemo(
    () => inboxFeed(items, enabledSources ?? []),
    [items, enabledSources],
  );
  const slack = useMemo(
    () => slackRows(hideDisabledSlack(items, enabledSources ?? [])),
    [items, enabledSources],
  );
  const navItems = useMemo(
    () => visibleNavItems(NAV_ITEMS, enabledSources ?? []),
    [enabledSources],
  );
  const sidebarItems = useMemo(() => sidebarNavItems(navItems), [navItems]);

  useShortcuts(
    bindShortcuts(GLOBAL_SHORTCUTS, {
      "meta+k": () =>
        openOverlay(appStore, () => {
          setPaletteGroup(undefined);
          setPaletteOpen(true);
        }),
      n: () => openOverlay(appStore, appStore.openCreateTicket),
      "?": () => openOverlay(appStore, () => setShortcutsOpen(true)),
      b: () =>
        openOverlay(appStore, () => {
          setPaletteGroup(BOARDS_GROUP);
          setPaletteOpen(true);
        }),
    }),
    {
      menuOpen: sheetOpen || board === null || setupWizardOpen,
      scopeId: "root",
    },
  );

  if (board === null) {
    return <BootScreen connection={connection} />;
  }

  const needsYouCount =
    decisions.data === undefined
      ? 0
      : buildAttentionQueue({
          boardKey,
          cards: board.cards,
          decisions: decisions.data,
          pushoverMissing: board.pushoverMissing ?? null,
          now: new Date(nowMs()),
        }).length;
  const orchestrator = sidebarOrchestrator(boardRecord, needsYouCount);
  const meetingItems = items.filter((item) => item.source === "meeting");
  const inboxCount = inboxWaitingCount(board.cards, inboxItems);
  const githubEnabled = board.enabledSources?.includes("github") === true;
  const prCount = githubEnabled
    ? items.filter((item) => item.source === "github" && item.state !== "done")
        .length
    : 0;
  const ticketsCount = board.cards.filter(isTicketCard).length;
  const sentryEnabled = board.enabledSources?.includes("sentry") === true;
  const errorCount = sentryEnabled ? items.filter(isListedError).length : 0;
  const slackCount = slack.filter((row) => row.unread).length;
  const pageCounts: Partial<Record<Page, number>> = {
    board: board.cards.length,
    inbox: inboxCount,
    tickets: ticketsCount,
    "pull-requests": githubEnabled ? buildPrRows(items, board.cards).length : 0,
    errors: errorCount,
    slack: slack.length,
    meetings: meetingItems.length,
  };
  const HeaderView = headerViews[route.page];
  const inWindow = (id: string) => board.cards.some((card) => card.id === id);

  const paletteCommands = buildCommands(
    {
      api: {
        moveCard: (id, column) =>
          moveCard(id, column).catch(() =>
            appStore.notice(
              `Couldn't move ${board.cards.find((c) => c.id === id)?.identifier ?? id}.`,
            ),
          ),
      },
      requestStart: (id) =>
        appStore.requestStart(id, startTarget(id, board.cards)),
      requestCleanup: appStore.openCleanup,
      openCard: selectCard,
      navigate,
      newTicket: () => openOverlay(appStore, appStore.openCreateTicket),
      meetingNotes: () => openOverlay(appStore, appStore.openMeetingNotes),
      syncNow: () =>
        void syncSources(
          actionApi(boardKey),
          board.enabledSources ?? [],
          appStore.notice,
        ),
      switchBoard,
      createBoard,
      split: splitEnabled
        ? {
            open: splitOpen,
            available: splitOther !== null,
            toggle: () =>
              void router.navigate({
                to: "/boards/$key",
                params: { key: primaryBoard },
                search: (prev) =>
                  splitOpen
                    ? { ...prev, split: undefined, dir: undefined }
                    : { ...prev, split: splitOther ?? undefined, dir: "row" },
              }),
          }
        : undefined,
      startOrchestrator: () => void startOrchestrator(),
    },
    navItems,
    selectedCardOf(board.cards, selectedCardId, pinned),
    boardItems,
    boardHasMain,
    orchestrator?.canStart ?? false,
  );
  return (
    <SidebarProvider
      open={sidebarOpen(preference, carousel)}
      onOpenChange={(next) => {
        if (!carousel) setPreference(next ? "expanded" : "collapsed");
      }}
      className="h-svh min-h-0 overflow-hidden [--sidebar-width-icon:var(--nav-width-collapsed)]! [--sidebar-width:var(--nav-width)]!"
    >
      <ShellFrame
        route={route}
        onNavigate={navigate}
        navItems={sidebarItems}
        counts={{
          inbox: inboxCount,
          meetings: meetingItems.length,
          "pull-requests": prCount,
          tickets: ticketsCount,
          errors: errorCount,
          slack: slackCount,
        }}
        sync={{
          syncedAt: board.syncedAt ?? null,
          connection,
          pollIntervalMs: board.pollIntervalMs ?? null,
          syncWarning: board.syncWarning ?? null,
          syncUnreachable: board.syncUnreachable ?? false,
          noSource: (board.enabledSources ?? []).length === 0,
        }}
        accountSlot={accountSlot}
        onOpenCreateTicket={() =>
          openOverlay(appStore, appStore.openCreateTicket)
        }
        carousel={carousel}
        boards={{
          items: boardItems,
          failed: boardList === undefined && listFailed,
          staleLabel: staleCountsLabel(counts),
          onOpenBoard: openBoard,
          onCreate: openCreateBoard,
          onRetry: () => void list.refetch(),
          orchestrator,
          orchestratorActive: routePage === "orchestrator",
          onOpenOrchestrator: () => navigate("orchestrator"),
        }}
        dashboards={{ items: dashboardRows, onOpenDashboard: openDashboard }}
        hasMainOrchestrator={boardHasMain}
        pageTitle={boardPageTitle(
          route.page,
          PAGE_TITLES[route.page],
          boardName,
        )}
        pageCount={pageCounts[route.page]}
        headerView={
          HeaderView ? (
            <PageErrorBoundary key={route.page} fallback={null}>
              <Suspense fallback={null}>
                <HeaderView />
              </Suspense>
            </PageErrorBoundary>
          ) : undefined
        }
        banner={<UpdateBannerContainer />}
        onMobileOpenChange={setSheetOpen}
        content={
          <PageErrorBoundary key={route.page}>{content}</PageErrorBoundary>
        }
        detail={detail}
        needsYouCount={needsYouCount}
      >
        {children}
        {shortcutsOpen && (
          <CheatSheet
            groups={[
              { title: "Global", rows: GLOBAL_SHORTCUTS },
              ...SHORTCUT_GROUPS_AFTER_GLOBAL,
            ]}
            onClose={() =>
              closeOverlay(appStore, () => setShortcutsOpen(false))
            }
          />
        )}
        {paletteOpen && (
          <CommandPaletteContainer
            commands={paletteCommands}
            initialGroup={paletteGroup}
            onClose={(ran) =>
              closeOverlay(appStore, () => setPaletteOpen(false), ran)
            }
            onOpenCard={(result) =>
              appStore.openSearchResult(result, inWindow(result.id))
            }
          />
        )}
        <Toaster
          theme={theme}
          position="bottom-center"
          offset={TOAST_OFFSET}
          mobileOffset={TOAST_OFFSET}
          toastOptions={{
            closeButtonAriaLabel: "Dismiss",
            classNames: {
              toast: "pointer-events-auto",
              description: "text-destructive-text!",
              actionButton: "bg-primary! text-primary-foreground!",
            },
          }}
        />
      </ShellFrame>
    </SidebarProvider>
  );
}
