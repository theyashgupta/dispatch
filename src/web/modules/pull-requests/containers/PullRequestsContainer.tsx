import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouteContext, useRouter } from "@tanstack/react-router";
import type { BoardSnapshot, Item } from "../../../../shared/types.js";
import {
  listedPrRows,
  NO_PR_FILTERS,
  type PrFilters,
  type PrRow,
} from "../../../../shared/pr-rows.js";
import {
  prReviewSessionId,
  type PrReviewSession,
} from "../../../../shared/pr-review.js";
import { pageLocation } from "../../../../shared/route.js";
import {
  CAROUSEL_QUERY,
  NARROW_QUERY,
} from "../../../../shared/media-queries.js";
import { useStoredPanelWidth } from "@/components/ui/hooks/use-side-panel-width";
import {
  reviewChatLayout,
  REVIEW_CHAT_WIDTH_KEY,
} from "../domain/pr-review-layout";
import { useMediaQuery } from "@/components/ui/hooks/use-media-query";
import { useAppStore } from "@/components/ui/hooks/use-app-store";
import { useLocalStorage } from "@/components/ui/hooks/use-local-storage";
import { useItems } from "@/components/ui/hooks/use-items";
import { cn } from "@/lib/utils";
import { useBoardSnapshot } from "@/queries/board-snapshot-queries";
import { setItemState } from "@/queries/item-actions-api";
import { useSourceConnectionQuery } from "@/queries/source-connection-queries";
import { PrList } from "@/modules/pull-requests/components/PrList";
import { PrDetailSheet } from "@/modules/pull-requests/components/PrDetailSheet";
import { PrListScroll } from "@/modules/pull-requests/components/PrListScroll";
import { PrListSkeleton } from "@/modules/pull-requests/components/PrListSkeleton";
import { PrPartialAlert } from "@/modules/pull-requests/components/PrPartialAlert";
import { PrRail } from "@/modules/pull-requests/components/PrRail";
import { PrFilterBar } from "@/modules/pull-requests/components/PrFilterBar";
import { PrRow as PrRowView } from "@/modules/pull-requests/components/PrRow";
import {
  githubConnectionNotice,
  prFailureText,
  reviewFailureText,
} from "@/modules/pull-requests/domain/pr-error-copy";
import { classifyPrQuery } from "@/modules/pull-requests/domain/pr-query";
import {
  addRecentPr,
  parseRecentPrs,
  refreshRecentPr,
  removeRecentPr,
} from "@/modules/pull-requests/domain/pr-recent";
import {
  isPinnedPr,
  lookupPlan,
  lookupSections,
  lookupState,
  recentRow,
  unlistedRecent,
} from "@/modules/pull-requests/domain/pr-lookup";
import {
  usePrSearchInput,
  useSettledPrSearch,
} from "@/modules/pull-requests/hooks/use-pr-search";
import {
  filterGroups,
  filterList,
  parseFilters,
} from "@/modules/pull-requests/domain/pr-filter";
import { prEmptyState } from "@/modules/pull-requests/domain/pr-list-copy";
import {
  groupByNextStep,
  listSessions,
  type NextStepRow,
  openSeverityCounts,
  pinnedRow,
  rowStateText,
} from "@/modules/pull-requests/domain/pr-list-rows";
import {
  stepsAfterOpen,
  stepsBackToList,
} from "@/modules/pull-requests/domain/pr-back";
import {
  prReviewStatus,
  lastFullRun,
} from "@/modules/pull-requests/domain/pr-review";
import {
  usePrBackKey,
  usePrShortcuts,
} from "@/modules/pull-requests/hooks/use-pr-shortcuts";
import {
  prReviewActions,
  useGithubReposQuery,
  usePrReviewSessionMutation,
  useGithubSyncOnFocus,
  usePrReviewsQuery,
  usePrLookup,
  useRecentPrDetails,
} from "@/modules/pull-requests/queries/pull-requests-queries";
import { useSingleFlight } from "@/queries/single-flight";
import { PrDetailContainer, type StartDialogSlot } from "./PrDetailContainer";

const LIST_ID = "pr-list";
const PAGE_ID = "pr-page";
const SHEET_ID = "pr-sheet";
const BACK_FALLBACK_MS = 500;

const parseCollapsed = (raw: unknown) => raw === true;

function focusRow(key: string | null) {
  if (key === null) return;
  document.getElementById(`pr-row-${key}`)?.focus({ preventScroll: true });
}

interface PullRequestsPageProps {
  board: BoardSnapshot;
  items: Item[];
  selectedKey: string | null;
  onSelect: (key: string) => void;
  onBack: () => void;
  login: string | null;
  boardRepos: string[] | null;
  loadError: string | null;
  connectionNotice: string | null;
  onRetry: () => void;
  reviews: readonly PrReviewSession[];
  onMarkRead: (itemId: string) => void;
  onNotice: (text: string) => void;
  renderStartDialog: StartDialogSlot;
}

export function PullRequestsContainer({
  selectedKey,
  renderStartDialog,
}: {
  selectedKey: string | null;
  renderStartDialog: StartDialogSlot;
}) {
  const { appStore } = useRouteContext({ from: "__root__" });
  const router = useRouter();
  const boardKey = useAppStore(appStore, (s) => s.board);
  const board = useBoardSnapshot(
    boardKey,
    useAppStore(appStore, (s) => s.doneLimit),
  );
  const items = useItems(board);
  const connection = useSourceConnectionQuery("github");
  const repos = useGithubReposQuery();
  const reviews = usePrReviewsQuery();
  const disconnected = connection.data?.connected === false;
  const refetchConnection = connection.refetch;
  const leaving = useRef(false);
  const backFallback = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    if (disconnected) void refetchConnection();
  }, [board?.syncedAt, disconnected, refetchConnection]);
  useEffect(() => {
    leaving.current = false;
    clearTimeout(backFallback.current);
  }, [selectedKey]);
  useEffect(() => () => clearTimeout(backFallback.current), []);
  const listSteps = () => router.history.location.state.prListSteps;
  const historyIndex = () => router.history.location.state.__TSR_index;
  function replaceWithList() {
    void router.navigate({
      href: pageLocation({ page: "pull-requests" }, boardKey),
      replace: true,
    });
  }
  function goBack() {
    if (leaving.current) return;
    leaving.current = true;
    const steps = stepsBackToList(listSteps(), historyIndex());
    if (steps === 0) {
      replaceWithList();
      return;
    }
    const before = historyIndex();
    router.history.go(-steps);
    clearTimeout(backFallback.current);
    backFallback.current = setTimeout(() => {
      if (!leaving.current) return;
      if (historyIndex() === before) replaceWithList();
      else leaving.current = false;
    }, BACK_FALLBACK_MS);
  }

  const sessions = listSessions(reviews.status, reviews.data);
  if (board == null || sessions === null) return <PullRequestsLoading />;
  return (
    <PullRequestsPage
      board={board}
      items={items}
      selectedKey={selectedKey}
      login={connection.data?.account ?? null}
      boardRepos={repos.data?.ok ? repos.data.repos : null}
      loadError={
        repos.data && !repos.data.ok
          ? prFailureText(
              repos.data.error,
              repos.data.message,
              repos.data.ssoUrl,
            )
          : null
      }
      connectionNotice={githubConnectionNotice(
        board.enabledSources?.includes("github") === true,
        connection.data,
      )}
      onRetry={() => {
        void repos.refetch();
        void connection.refetch();
      }}
      reviews={sessions}
      onSelect={(key) => {
        void router.navigate({
          href: pageLocation({ page: "pull-requests", id: key }, boardKey),
          state: {
            prListSteps: stepsAfterOpen(
              selectedKey === null,
              listSteps(),
              historyIndex(),
            ),
          },
        });
      }}
      onBack={goBack}
      onMarkRead={(id) => void setItemState(id, "read")}
      onNotice={appStore.notice}
      renderStartDialog={renderStartDialog}
    />
  );
}

function PullRequestsLoading() {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <PrListScroll>
        <PrListSkeleton />
      </PrListScroll>
    </div>
  );
}

function PullRequestsPage({
  board,
  items,
  selectedKey,
  login,
  boardRepos,
  loadError,
  connectionNotice,
  onRetry,
  reviews,
  onSelect,
  onBack,
  onMarkRead,
  onNotice,
  renderStartDialog,
}: PullRequestsPageProps) {
  const narrow = useMediaQuery(CAROUSEL_QUERY);
  const scrollRef = useRef<HTMLDivElement>(null);
  const savedScroll = useRef(0);
  const [filters, setFilters] = useState<PrFilters>(NO_PR_FILTERS);
  const sheet = useMediaQuery(NARROW_QUERY);
  const [selection, setSelection] = useLocalStorage(
    "dsp.pr.filters",
    parseFilters,
  );
  const [search, setSearch] = useState("");
  const [lastSelectedRow, setLastSelectedRow] = useState<PrRow | null>(null);
  const [cursorKey, setCursorKey] = useState<string | null>(null);
  const [gone, setGone] = useState<ReadonlySet<string>>(() => new Set());
  const [collapsed, setCollapsed] = useLocalStorage(
    "dsp.pr.list.collapsed",
    parseCollapsed,
  );
  const again = usePrReviewSessionMutation();
  const [pickRun, onPickRun] = useState<string | null>(null);
  const runAgain = useSingleFlight(again.mutate);
  const allRows = useMemo(
    () => listedPrRows(items, board.items ?? [], board.cards),
    [items, board.items, board.cards],
  );
  const rows = useMemo(
    () => allRows.filter((row) => !gone.has(row.key)),
    [allRows, gone],
  );
  useEffect(() => {
    const present = new Set(allRows.map((row) => row.key));
    setGone((keys) => {
      const kept = [...keys].filter((key) => present.has(key));
      return kept.length === keys.size ? keys : new Set(kept);
    });
  }, [allRows]);
  const sessions = useMemo(
    () => new Map(reviews.map((session) => [session.id, session])),
    [reviews],
  );
  const sessionOf = (row: PrRow) =>
    sessions.get(prReviewSessionId(row.owner, row.name, row.number));
  const connected = board.enabledSources?.includes("github") === true;
  const [recent, setRecent] = useLocalStorage("dsp.pr.recent", parseRecentPrs);
  const query = classifyPrQuery(search);
  const local = query.kind === "empty" || query.kind === "text";
  const filterText = query.kind === "text" ? search : "";
  const settled = useSettledPrSearch(search);
  const plan = lookupPlan(query, rows, connected, settled, connectionNotice);
  const result = usePrLookup(plan.fetchTarget);
  const { match, loading, searchMessage } = lookupState(plan, result, login);
  const saved = unlistedRecent(recent, rows);
  const cached = useRecentPrDetails(saved);
  const recentRows = saved.map((entry, index) => {
    const data = cached[index].data;
    return recentRow(entry, data?.ok ? data.detail : undefined);
  });
  const selectedIndex = recentRows.findIndex((row) => row.key === selectedKey);
  const savedSelection = saved[selectedIndex];
  const selectedData = cached[selectedIndex]?.data;
  useEffect(() => {
    if (!savedSelection || !selectedData?.ok) return;
    const updated = refreshRecentPr(
      recent,
      savedSelection,
      selectedData.detail,
    );
    if (updated !== recent) setRecent(updated);
  }, [recent, savedSelection, selectedData, setRecent]);
  const options = useMemo(
    () => filterGroups(rows, selection),
    [rows, selection],
  );
  const { visible, counts } = useMemo(
    () => filterList(rows, selection, filters, login, filterText, selectedKey),
    [rows, selection, filters, login, filterText, selectedKey],
  );
  const groups = useMemo(
    () =>
      groupByNextStep(visible, (row) =>
        sessions.get(prReviewSessionId(row.owner, row.name, row.number)),
      ),
    [visible, sessions],
  );
  const sections = lookupSections(
    query.kind,
    match ? [match] : local ? recentRows : [],
    groups,
    sessionOf,
    filterText,
  );
  const orderedRows = sections.flatMap((section) =>
    section.rows.map((entry) => entry.row),
  );
  const lastKey = lastSelectedRow?.key ?? null;
  const cursorShown = cursorKey ?? lastKey;
  const returnedKey =
    cursorKey === null || cursorKey === lastKey ? lastKey : null;
  const cursorRow = orderedRows.find((row) => row.key === cursorShown);
  useGithubSyncOnFocus(connected);
  const partial = board.syncWarning?.startsWith("github ") === true;
  const filtered =
    search.trim() !== "" ||
    filters.mine ||
    filters.reviewRequested ||
    options.some((group) => selection[group.key].length > 0);
  const selectedRow = connected
    ? pinnedRow(rows, selectedKey, lastSelectedRow, recentRows)
    : null;

  if (
    selectedRow !== null &&
    selectedRow !== lastSelectedRow &&
    (!savedSelection ||
      selectedRow.key !== lastSelectedRow?.key ||
      selectedRow.title !== lastSelectedRow.title ||
      selectedRow.author !== lastSelectedRow.author)
  ) {
    setLastSelectedRow(selectedRow);
  }
  const sheetRow = selectedRow ?? lastSelectedRow;
  const [chat, setChat] = useState<{ close: () => void } | null>(null);
  const savedWidth = useStoredPanelWidth(REVIEW_CHAT_WIDTH_KEY);
  const [pageWidth, setPageWidth] = useState(0);
  useLayoutEffect(() => {
    if (narrow) return;
    const page = document.getElementById(PAGE_ID);
    if (!page) return;
    const measure = () => setPageWidth(page.getBoundingClientRect().width);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(page);
    return () => observer.disconnect();
  }, [narrow]);
  const { layout, chatWidth } =
    chat && !narrow
      ? reviewChatLayout(pageWidth, savedWidth)
      : { layout: "list", chatWidth: undefined };

  function expandList() {
    if (layout !== "list") chat?.close();
    setCollapsed(false);
  }

  function renderDetail(row: PrRow | null, scopeId: string) {
    if (row === null) return null;
    return (
      <PrDetailContainer
        pickRun={pickRun}
        onPickRun={onPickRun}
        chatLayout={{
          chatWidth,
          expanded: layout === "expanded",
          onChange: setChat,
        }}
        key={row.key}
        row={row}
        login={login}
        scopeId={scopeId}
        pinned={isPinnedPr(row, rows, recentRows)}
        onBack={onBack}
        onNotice={onNotice}
        renderStartDialog={renderStartDialog}
        onGone={(isGone) =>
          setGone((keys) => {
            if (keys.has(row.key) === isGone) return keys;
            const next = new Set(keys);
            if (isGone) next.add(row.key);
            else next.delete(row.key);
            return next;
          })
        }
      />
    );
  }

  function handleSelect(row: PrRow) {
    if ((match === row && !plan.listed) || recentRows.includes(row)) {
      setRecent(addRecentPr(recent, row));
    }
    if (match === row) setSearch("");
    if (selectedKey === null) {
      savedScroll.current = scrollRef.current?.scrollTop ?? 0;
    }
    setCursorKey(row.key);
    onSelect(row.key);
    if (row.unread && row.itemId) onMarkRead(row.itemId);
  }

  function handleAction({ row, action }: NextStepRow) {
    const session = sessionOf(row);
    if (action.kind !== "run-again" || !session) {
      handleSelect(row);
      return;
    }
    setCursorKey(row.key);
    const last = session.runs.at(-1);
    const mode = action.mode ?? last?.kind ?? "review";
    if (mode === "review" && last && !lastFullRun(session)) {
      onPickRun(last.id);
      handleSelect(row);
      return;
    }
    runAgain(prReviewActions.again(session, mode), {
      onSuccess: (outcome) => {
        if (!outcome.ok && outcome.error === "playbook-needed" && last) {
          onPickRun(last.id);
          handleSelect(row);
          return;
        }
        if (!outcome.ok) onNotice(reviewFailureText(outcome));
      },
    });
  }

  const input = usePrSearchInput({
    search,
    change: setSearch,
    expand: expandList,
    row: match,
    loading,
    open: handleSelect,
  });

  usePrShortcuts({
    scopeId: LIST_ID,
    rows: orderedRows,
    cursor: cursorRow,
    onCursorChange: setCursorKey,
    onSelect: handleSelect,
    ownsBody: selectedRow === null,
  });

  const open = selectedRow !== null && !narrow;
  const railShown = open && (collapsed || layout === "rail");

  usePrBackKey({ scopeId: PAGE_ID, enabled: open, onBack });

  useEffect(() => {
    if (selectedKey === null || !open) return;
    document
      .getElementById(`pr-row-${selectedKey}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [selectedKey, open]);

  useLayoutEffect(() => {
    if (selectedKey !== null || lastKey === null) return;
    if (scrollRef.current) scrollRef.current.scrollTop = savedScroll.current;
    document
      .getElementById(`pr-row-${lastKey}`)
      ?.scrollIntoView({ block: "nearest" });
    focusRow(lastKey);
  }, [selectedKey, lastKey]);
  const list = (
    <PrList
      id={LIST_ID}
      layout={open || narrow ? "pane" : "table"}
      sections={sections}
      total={orderedRows.length}
      connected={connected}
      partial={partial}
      notice={local && rows.length > 0 ? connectionNotice : null}
      searchMessage={searchMessage}
      filtered={filtered}
      empty={prEmptyState({
        repos: boardRepos,
        hasRows: rows.length > 0,
        loadError: loadError ?? connectionNotice,
      })}
      toolbar={
        <PrFilterBar
          compact={open}
          input={input}
          filters={filters}
          search={search}
          counts={counts}
          sheet={sheet}
          groups={options}
          selection={selection}
          onSelection={setSelection}
          onChange={setFilters}
          onSearchChange={setSearch}
        />
      }
      renderRow={(entry, section) => {
        const session = sessionOf(entry.row);
        const id = prReviewSessionId(
          entry.row.owner,
          entry.row.name,
          entry.row.number,
        );
        return (
          <PrRowView
            key={entry.row.key}
            row={entry.row}
            step={entry.step}
            onRemove={
              section.step === "recent"
                ? () => setRecent(removeRecentPr(recent, entry.row))
                : undefined
            }
            action={entry.action}
            stateText={entry.stateText ?? rowStateText(session)}
            severities={openSeverityCounts(session)}
            layout={open || narrow ? "pane" : "table"}
            selected={entry.row.key === (selectedKey ?? returnedKey)}
            busy={again.isPending && again.variables.id === id}
            onSelect={() => handleSelect(entry.row)}
            onAction={() => handleAction(entry)}
          />
        );
      }}
      onClearFilters={() => {
        setFilters(NO_PR_FILTERS);
        setSelection(parseFilters(undefined));
        setSearch("");
      }}
      onRetry={onRetry}
      onCollapse={open ? () => setCollapsed(true) : undefined}
      scrollRef={scrollRef}
      onScroll={
        selectedKey === null
          ? () => {
              savedScroll.current = scrollRef.current?.scrollTop ?? 0;
            }
          : undefined
      }
      onOpenSettings={() => {
        window.location.hash = `#${pageLocation({ page: "settings" }, board.boardKey)}`;
      }}
    />
  );

  if (narrow) {
    return (
      <>
        <div id={PAGE_ID} className="flex min-h-0 min-w-0 flex-1 flex-col">
          {list}
        </div>
        <PrDetailSheet
          id={SHEET_ID}
          open={selectedRow !== null}
          title={sheetRow?.title ?? ""}
          onClose={onBack}
          onClosed={() => focusRow(lastKey)}
        >
          {renderDetail(sheetRow, SHEET_ID)}
        </PrDetailSheet>
      </>
    );
  }

  return (
    <div id={PAGE_ID} className="flex min-h-0 min-w-0 flex-1">
      {layout === "expanded" ? null : railShown ? (
        <PrRail
          id={LIST_ID}
          rows={orderedRows}
          selectedKey={selectedKey}
          statusOf={(row) => prReviewStatus(sessionOf(row))}
          onSelect={handleSelect}
          onExpand={expandList}
        />
      ) : (
        <div
          className={cn(
            "flex h-full min-h-0 flex-col",
            open ? "w-85 flex-none border-r border-border" : "min-w-0 flex-1",
          )}
        >
          {list}
        </div>
      )}
      {open ? (
        <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
          {railShown && partial ? <PrPartialAlert /> : null}
          {renderDetail(selectedRow, PAGE_ID)}
        </div>
      ) : null}
    </div>
  );
}
