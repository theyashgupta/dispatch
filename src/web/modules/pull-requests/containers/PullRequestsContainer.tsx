import { useMemo, useState } from "react";
import { useRouteContext, useRouter } from "@tanstack/react-router";
import type { BoardSnapshot, Item } from "../../../../shared/types.js";
import {
  buildPrRows,
  heldPrItems,
  filterPrRows,
  NO_PR_FILTERS,
  prFilterOptions,
  type PrFilters,
  type PrRow,
} from "../../../../shared/pr-rows.js";
import {
  prReviewSessionId,
  type PrReviewSession,
} from "../../../../shared/pr-review.js";
import { pageLocation } from "../../../../shared/route.js";
import { DetailScroll } from "@/components/DetailPaneBody";
import { SplitPane } from "@/components/SplitPane";
import { CAROUSEL_QUERY } from "../../../../shared/media-queries.js";
import { useMediaQuery } from "@/components/ui/hooks/use-media-query";
import { useAppStore } from "@/components/ui/hooks/use-app-store";
import { useLocalStorage } from "@/components/ui/hooks/use-local-storage";
import { useItems } from "@/components/ui/hooks/use-items";
import { useBoardSnapshot } from "@/queries/board-snapshot-queries";
import { setItemState } from "@/queries/item-actions-api";
import { useSourceConnectionQuery } from "@/queries/source-connection-queries";
import { PrList } from "@/modules/pull-requests/components/PrList";
import { PrDetailSheet } from "@/modules/pull-requests/components/PrDetailSheet";
import { PrListScroll } from "@/modules/pull-requests/components/PrListScroll";
import { PrListSkeleton } from "@/modules/pull-requests/components/PrListSkeleton";
import { PrNoSelection } from "@/modules/pull-requests/components/PrNoSelection";
import { PrPartialAlert } from "@/modules/pull-requests/components/PrPartialAlert";
import { PrRail } from "@/modules/pull-requests/components/PrRail";
import { PrRow as PrRowView } from "@/modules/pull-requests/components/PrRow";
import { prEmptyState } from "@/modules/pull-requests/domain/pr-list-copy";
import { groupPrRows } from "@/modules/pull-requests/domain/pr-list-rows";
import { prReviewStatus } from "@/modules/pull-requests/domain/pr-review";
import { usePrShortcuts } from "@/modules/pull-requests/hooks/use-pr-shortcuts";
import {
  useGithubReposQuery,
  usePrReviewsQuery,
} from "@/modules/pull-requests/queries/pull-requests-queries";
import { PrDetailContainer } from "./PrDetailContainer";

const SCOPE_ID = "pr-list";

const NO_REVIEWS: PrReviewSession[] = [];

const parseCollapsed = (raw: unknown) => raw !== false;

interface PullRequestsPageProps {
  board: BoardSnapshot;
  items: Item[];
  selectedKey: string | null;
  onSelect: (key: string | null) => void;
  login: string | null;
  boardRepos: string[] | null;
  reviews: PrReviewSession[];
  onMarkRead: (itemId: string) => void;
  onNotice: (text: string) => void;
}

export function PullRequestsContainer({
  selectedKey,
}: {
  selectedKey: string | null;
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
  if (board == null) return <PullRequestsLoading />;
  return (
    <PullRequestsPage
      board={board}
      items={items}
      selectedKey={selectedKey}
      login={connection.data?.account ?? null}
      boardRepos={repos.data?.ok ? repos.data.repos : null}
      reviews={reviews.data ?? NO_REVIEWS}
      onSelect={(key) =>
        void router.navigate({
          href: pageLocation(
            { page: "pull-requests", id: key ?? undefined },
            boardKey,
          ),
          replace: true,
        })
      }
      onMarkRead={(id) => void setItemState(id, "read")}
      onNotice={appStore.notice}
    />
  );
}

function PullRequestsLoading() {
  const narrow = useMediaQuery(CAROUSEL_QUERY);
  return (
    <SplitPane
      only={narrow ? "list" : undefined}
      list={
        <PrListScroll>
          <PrListSkeleton />
        </PrListScroll>
      }
      detail={<PrNoSelection />}
    />
  );
}

function PullRequestsPage({
  board,
  items,
  selectedKey,
  login,
  boardRepos,
  reviews,
  onSelect,
  onMarkRead,
  onNotice,
}: PullRequestsPageProps) {
  const narrow = useMediaQuery(CAROUSEL_QUERY);
  const [filters, setFilters] = useState<PrFilters>(NO_PR_FILTERS);
  const [lastSelectedRow, setLastSelectedRow] = useState<PrRow | null>(null);
  const [cursorKey, setCursorKey] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useLocalStorage(
    "dsp.pr.list.collapsed",
    parseCollapsed,
  );
  const rows = useMemo(
    () =>
      buildPrRows([...items, ...heldPrItems(board.items ?? [])], board.cards),
    [items, board.items, board.cards],
  );
  const visibleRows = useMemo(
    () => filterPrRows(rows, filters, login),
    [rows, filters, login],
  );
  const groups = useMemo(
    () => groupPrRows(visibleRows, login),
    [visibleRows, login],
  );
  const orderedRows = useMemo(() => groups.flatMap((g) => g.rows), [groups]);
  const sessions = useMemo(
    () => new Map(reviews.map((session) => [session.id, session])),
    [reviews],
  );
  const cursorRow = orderedRows.find((row) => row.key === cursorKey);
  const authors = useMemo(() => prFilterOptions(rows, "author"), [rows]);
  const repoOptions = useMemo(() => prFilterOptions(rows, "repo"), [rows]);
  const connected = board.enabledSources?.includes("github") === true;
  const partial = board.syncWarning?.startsWith("github ") === true;
  const selectedRow = connected
    ? (rows.find((row) => row.key === selectedKey) ?? null)
    : null;

  if (selectedRow !== null && selectedRow !== lastSelectedRow) {
    setLastSelectedRow(selectedRow);
  }
  const sheetRow = selectedRow ?? lastSelectedRow;
  const statusOf = (row: PrRow) =>
    prReviewStatus(
      sessions.get(prReviewSessionId(row.owner, row.name, row.number)),
    );

  function renderDetail(row: PrRow | null) {
    if (row === null) {
      return connected ? (
        <PrNoSelection />
      ) : (
        <DetailScroll>{null}</DetailScroll>
      );
    }
    return (
      <PrDetailContainer
        key={row.key}
        row={row}
        login={login}
        onBack={narrow ? () => onSelect(null) : undefined}
        onNotice={onNotice}
      />
    );
  }

  function handleSelect(row: PrRow) {
    setCursorKey(row.key);
    onSelect(row.key);
    if (row.unread && row.itemId) onMarkRead(row.itemId);
  }

  usePrShortcuts({
    scopeId: SCOPE_ID,
    rows: orderedRows,
    cursor: cursorRow,
    onCursorChange: setCursorKey,
    onSelect: handleSelect,
  });

  const railShown = !narrow && collapsed && selectedRow !== null;

  return (
    <>
      <SplitPane
        only={narrow ? "list" : undefined}
        collapsed={railShown}
        onCollapsedChange={setCollapsed}
        rail={
          <PrRail
            id={SCOPE_ID}
            rows={orderedRows}
            selectedKey={selectedKey}
            statusOf={statusOf}
            onSelect={handleSelect}
            onExpand={() => setCollapsed(false)}
          />
        }
        list={
          <PrList
            id={SCOPE_ID}
            groups={groups}
            rows={orderedRows}
            connected={connected}
            partial={partial}
            empty={prEmptyState({
              repos: boardRepos,
              hasRows: rows.length > 0,
            })}
            filters={filters}
            authors={authors}
            repos={repoOptions}
            renderRow={(row) => (
              <PrRowView
                key={row.key}
                row={row}
                status={statusOf(row)}
                selected={row.key === selectedKey}
                onSelect={() => handleSelect(row)}
              />
            )}
            onFiltersChange={setFilters}
            onClearFilters={() => setFilters(NO_PR_FILTERS)}
            onCollapse={
              !narrow && selectedRow !== null
                ? () => setCollapsed(true)
                : undefined
            }
            onOpenSettings={() => {
              window.location.hash = `#${pageLocation({ page: "settings" }, board.boardKey)}`;
            }}
          />
        }
        detail={
          narrow ? null : (
            <>
              {railShown && partial ? <PrPartialAlert /> : null}
              {renderDetail(selectedRow)}
            </>
          )
        }
      />
      {narrow && (
        <PrDetailSheet
          open={selectedRow !== null}
          title={sheetRow?.title ?? ""}
          onClose={() => onSelect(null)}
        >
          {renderDetail(sheetRow)}
        </PrDetailSheet>
      )}
    </>
  );
}
