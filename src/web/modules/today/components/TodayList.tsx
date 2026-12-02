import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
} from "@/components/ui/pagination";
import { EntryRow } from "./EntryRow";
import { TodayHeader } from "./TodayHeader";
import type { TodayEntry, TodayWindow } from "@/modules/today/domain/p0";
import { pagerState } from "@/modules/today/domain/pager-state";
import { TODAY_PAGE_SIZE, type Paged } from "@/modules/today/domain/today-view";
import type { ReactNode } from "react";

interface TodayListProps {
  list: Paged<TodayEntry>;
  p0Keys: ReadonlySet<string>;
  poolSize: number;
  range: TodayWindow;
  onRangeChange: (range: TodayWindow) => void;
  count: number;
  onCountChange: (count: number) => void;
  chips: ReactNode;
  onPageChange: (page: number) => void;
  onOpen: (entry: TodayEntry) => void;
  now: number;
}

export function TodayList({
  list,
  p0Keys,
  poolSize,
  range,
  onRangeChange,
  count,
  onCountChange,
  chips,
  onPageChange,
  onOpen,
  now,
}: TodayListProps) {
  const { rows, page: current, pages } = list;
  const { previousDisabled, nextDisabled } = pagerState(current, pages);
  return (
    <section aria-label="Top of your list">
      <Card className="gap-0 py-0">
        <TodayHeader
          shown={rows.length}
          poolSize={poolSize}
          range={range}
          onRangeChange={onRangeChange}
          count={count}
          onCountChange={onCountChange}
        />
        {chips}
        {rows.length === 0 ? (
          <p className="m-0 p-(--space-lg) text-base text-muted-foreground">
            Nothing needs you right now.
          </p>
        ) : (
          <ol role="list" className="m-0 flex list-none flex-col p-0">
            {rows.map((entry, index) => (
              <li key={entry.key}>
                <EntryRow
                  entry={entry}
                  id={`today-row-${entry.key}`}
                  number={(current - 1) * TODAY_PAGE_SIZE + index + 1}
                  p0={p0Keys.has(entry.key)}
                  now={now}
                  onOpen={onOpen}
                />
              </li>
            ))}
          </ol>
        )}
        {pages > 1 ? (
          <Pagination className="mx-0 justify-end border-t border-border px-(--space-lg) py-2">
            <PaginationContent className="gap-2">
              <PaginationItem>
                <Button
                  variant="secondary"
                  size="md"
                  disabled={previousDisabled}
                  onClick={() => onPageChange(current - 1)}
                >
                  Previous
                </Button>
              </PaginationItem>
              <PaginationItem>
                <span className="block text-sm leading-(--line-body) text-muted-foreground">
                  Page {current} of {pages}
                </span>
              </PaginationItem>
              <PaginationItem>
                <Button
                  variant="secondary"
                  size="md"
                  disabled={nextDisabled}
                  onClick={() => onPageChange(current + 1)}
                >
                  Next
                </Button>
              </PaginationItem>
            </PaginationContent>
          </Pagination>
        ) : null}
      </Card>
    </section>
  );
}
