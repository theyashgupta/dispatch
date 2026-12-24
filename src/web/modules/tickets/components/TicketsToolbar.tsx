import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { TicketLoading } from "@/modules/tickets/domain/ticket-loading";
import {
  TICKETS_GROUP_BY,
  type TicketsGroupBy,
} from "@/modules/tickets/domain/ticket-rows";

interface TicketsToolbarProps {
  search: string;
  loading: TicketLoading;
  onLoadMore: () => void;
  onSearchChange: (value: string) => void;
  groupBy: TicketsGroupBy;
  onGroupByChange: (value: TicketsGroupBy) => void;
  visibleCount: number;
  totalCount: number;
}

const GROUP_LABEL: Record<TicketsGroupBy, string> = {
  none: "No grouping",
  status: "Group by status",
  priority: "Group by priority",
  project: "Group by project",
  cycle: "Group by cycle",
  team: "Group by team",
};

export function TicketsToolbar({
  search,
  loading: { hint, button },
  onLoadMore,
  onSearchChange,
  groupBy,
  onGroupByChange,
  visibleCount,
  totalCount,
}: TicketsToolbarProps) {
  const counter =
    search.trim() !== "" ? `${visibleCount} of ${totalCount} rows` : null;
  const message = hint ?? counter;
  return (
    <div className="flex flex-none flex-wrap items-center gap-2 border-b border-border bg-(--surface-column) px-4 py-2">
      <div className="relative w-55 max-w-full flex-none">
        <Search
          className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          type="text"
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search tickets"
          aria-label="Search tickets"
          className="w-full pl-8"
        />
      </div>
      <Select
        value={groupBy}
        onValueChange={(value) => onGroupByChange(value as TicketsGroupBy)}
      >
        <SelectTrigger aria-label="Group by" className="flex-none">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {TICKETS_GROUP_BY.map((key) => (
            <SelectItem key={key} value={key}>
              {GROUP_LABEL[key]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <div className="flex-1" />
      {message != null ? (
        <span className="text-sm whitespace-nowrap text-muted-foreground">
          {message}
        </span>
      ) : null}
      {button != null && (
        <Button
          type="button"
          variant="secondary"
          disabled={button === "Loading…"}
          onClick={onLoadMore}
        >
          {button}
        </Button>
      )}
    </div>
  );
}
