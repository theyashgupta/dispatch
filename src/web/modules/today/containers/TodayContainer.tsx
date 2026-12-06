import { useState } from "react";
import { useRouteContext } from "@tanstack/react-router";
import { pinFromBoard } from "../../../../shared/pinned-card.js";
import { nowMs } from "../../../../shared/format-age.js";
import type { BoardSnapshot, Item } from "../../../../shared/types.js";
import { useAppStore } from "@/components/ui/hooks/use-app-store";
import { useItems } from "@/components/ui/hooks/use-items";
import { Agenda } from "@/modules/today/components/Agenda";
import { CountChips } from "@/modules/today/components/CountChips";
import { TodayDate } from "@/modules/today/components/TodayDate";
import { useP0Preferences } from "@/modules/today/hooks/use-p0-preferences";
import { TodayList } from "@/modules/today/components/TodayList";
import { rankToday } from "@/modules/today/domain/p0";
import {
  buildTodayModel,
  longDate,
  visibleAgenda,
} from "@/modules/today/domain/today-view";
import { useBoardSnapshot } from "@/queries/board-snapshot-queries";

interface TodayPageProps {
  board: BoardSnapshot;
  allItems: Item[];
  onSelectCard: (id: string) => void;
}

export function TodayContainer() {
  const { appStore } = useRouteContext({ from: "__root__" });
  const boardKey = useAppStore(appStore, (s) => s.board);
  const board = useBoardSnapshot(
    boardKey,
    useAppStore(appStore, (s) => s.doneLimit),
  );
  const items = useItems(board);
  if (board == null) return null;
  return (
    <TodayPage
      board={board}
      allItems={items}
      onSelectCard={(id) =>
        appStore.selectCard(id, pinFromBoard(id, board.cards))
      }
    />
  );
}

function TodayPage({ board, allItems, onSelectCard }: TodayPageProps) {
  const [filter, setFilter] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const { range, setRange, count, setCount } = useP0Preferences();

  const nowTs = nowMs();
  const now = new Date(nowTs);
  const pool = rankToday(board.cards, range, nowTs);
  const view = buildTodayModel(pool, count, filter, page);
  const events = visibleAgenda(board.enabledSources, allItems, now);

  return (
    <>
      <TodayDate date={longDate(now)} />
      <Agenda events={events} />
      <TodayList
        list={view.list}
        p0Keys={new Set(view.picks.map((entry) => entry.key))}
        poolSize={pool.length}
        range={range}
        onRangeChange={(next) => {
          if (next === range) return;
          setRange(next);
          setFilter(null);
          setPage(1);
        }}
        count={count}
        onCountChange={setCount}
        chips={
          <CountChips
            chips={view.chips}
            filter={view.filter}
            onFilterChange={(next) => {
              setFilter(next);
              setPage(1);
            }}
          />
        }
        onPageChange={setPage}
        onOpen={(entry) => onSelectCard(entry.card.id)}
        now={nowTs}
      />
    </>
  );
}
