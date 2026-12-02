import { CAROUSEL_QUERY } from "../../../../shared/media-queries.js";
import type { FilterOption } from "../../../../shared/types.js";
import { MultiSelect } from "@/components/MultiSelect";
import { SlidersHorizontal, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMediaQuery } from "@/components/ui/hooks/use-media-query";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Toggle } from "@/components/ui/toggle";
import {
  INBOX_RANGES,
  isInboxRange,
  type InboxGroupBy,
  type InboxRange,
} from "@/modules/inbox/domain/inbox-rows";

interface InboxToolbarProps {
  search: string;
  onSearchChange: (value: string) => void;
  sourceOptions: FilterOption[];
  selectedSourceIds: string[];
  onSourcesChange: (ids: string[]) => void;
  range: InboxRange;
  onRangeChange: (range: InboxRange) => void;
  unreadOnly: boolean;
  onUnreadOnlyChange: (value: boolean) => void;
  showDismissed: boolean;
  onShowDismissedChange: (value: boolean) => void;
  groupBy: InboxGroupBy;
  onGroupByChange: (value: InboxGroupBy) => void;
  unreadCount: number;
  onMarkAllRead: () => void;
  visibleCount: number;
  totalCount: number;
}

const RANGE_LABEL: Record<InboxRange, string> = {
  all: "All time",
  today: "Today",
  "3d": "Last 3 days",
  week: "Last week",
};

const GROUP_LABEL: Record<InboxGroupBy, string> = {
  none: "No grouping",
  source: "Group by source",
  type: "Group by type",
  state: "Group by state",
};

export function InboxToolbar({
  search,
  onSearchChange,
  sourceOptions,
  selectedSourceIds,
  onSourcesChange,
  range,
  onRangeChange,
  unreadOnly,
  onUnreadOnlyChange,
  showDismissed,
  onShowDismissedChange,
  groupBy,
  onGroupByChange,
  unreadCount,
  onMarkAllRead,
  visibleCount,
  totalCount,
}: InboxToolbarProps) {
  const narrow = useMediaQuery(CAROUSEL_QUERY);
  const filtersActive =
    search.trim() !== "" ||
    selectedSourceIds.length > 0 ||
    range !== "all" ||
    unreadOnly ||
    showDismissed;
  const hiddenFilterCount =
    (range !== "all" ? 1 : 0) +
    (groupBy !== "none" ? 1 : 0) +
    (showDismissed ? 1 : 0);
  const rowsText = filtersActive ? (
    <span className="text-sm leading-(--line-body) whitespace-nowrap text-muted-foreground">
      {`${visibleCount} of ${totalCount} rows`}
    </span>
  ) : null;

  const rangeSelect = (
    <Select
      value={range}
      onValueChange={(value) => {
        if (isInboxRange(value)) onRangeChange(value);
      }}
    >
      <SelectTrigger aria-label="Time range">
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper">
        {INBOX_RANGES.map((key) => (
          <SelectItem key={key} value={key}>
            {RANGE_LABEL[key]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
  const dismissedToggle = (
    <Toggle
      variant="segmented"
      pressed={showDismissed}
      onPressedChange={onShowDismissedChange}
    >
      Dismissed
    </Toggle>
  );
  const groupSelect = (
    <Select
      value={groupBy}
      onValueChange={(value) => onGroupByChange(value as InboxGroupBy)}
    >
      <SelectTrigger aria-label="Group by">
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper">
        {(Object.keys(GROUP_LABEL) as InboxGroupBy[]).map((key) => (
          <SelectItem key={key} value={key}>
            {GROUP_LABEL[key]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
  const searchInput = (
    <div className="relative w-55 max-w-full flex-none">
      <Search
        className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <Input
        type="text"
        value={search}
        onChange={(event) => onSearchChange(event.target.value)}
        placeholder="Search inbox"
        aria-label="Search inbox"
        className="w-full pl-8"
      />
    </div>
  );
  const sources = (
    <div className="w-40 shrink-0">
      <MultiSelect
        label="Source filter"
        placeholder="All sources"
        options={sourceOptions}
        selected={selectedSourceIds}
        emptyText="No sources"
        onChange={onSourcesChange}
      />
    </div>
  );
  const unreadToggle = (
    <Toggle
      variant="segmented"
      pressed={unreadOnly}
      onPressedChange={onUnreadOnlyChange}
    >
      Unread only
    </Toggle>
  );
  const markAllRead = (
    <Button
      variant="secondary"
      size="md"
      disabled={unreadCount === 0}
      onClick={onMarkAllRead}
    >
      Mark all read
    </Button>
  );

  if (narrow) {
    return (
      <div className="flex shrink-0 flex-col gap-2 border-b border-border bg-(--surface-column) px-4 py-2">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">{searchInput}</div>
          {markAllRead}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {sources}
          {unreadToggle}
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="secondary" size="md">
                <SlidersHorizontal aria-hidden="true" />
                {hiddenFilterCount > 0
                  ? `Filters ${hiddenFilterCount}`
                  : "Filters"}
              </Button>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              className="flex w-64 flex-col items-stretch gap-2"
            >
              {rangeSelect}
              {groupSelect}
              {dismissedToggle}
            </PopoverContent>
          </Popover>
          {rowsText}
        </div>
      </div>
    );
  }

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-(--surface-column) px-4 py-2">
      {searchInput}
      {sources}
      {rangeSelect}
      {unreadToggle}
      {dismissedToggle}
      {groupSelect}
      {markAllRead}
      <div className="flex-auto" />
      {rowsText}
    </div>
  );
}
