import type { ReactNode } from "react";
import { PanelLeftClose } from "lucide-react";
import type {
  PrFilters,
  PrRow as PrRowData,
} from "../../../../shared/pr-rows.js";
import { ConnectSourceEmpty } from "@/components/ConnectSourceEmpty";
import { ListGroup } from "@/components/ListGroup";
import { Button } from "@/components/ui/button";
import type { PrEmptyState } from "@/modules/pull-requests/domain/pr-list-copy";
import type { PrGroup } from "@/modules/pull-requests/domain/pr-list-rows";
import { PrEmpty } from "./PrEmpty";
import { PrPartialAlert } from "./PrPartialAlert";
import { PrFilterBar } from "./PrFilterBar";
import { PrListScroll } from "./PrListScroll";

interface PrListProps {
  id: string;
  groups: PrGroup[];
  rows: readonly PrRowData[];
  connected: boolean;
  partial: boolean;
  empty: PrEmptyState;
  filters: PrFilters;
  authors: string[];
  repos: string[];
  renderRow: (row: PrRowData) => ReactNode;
  onFiltersChange: (filters: PrFilters) => void;
  onClearFilters: () => void;
  onOpenSettings: () => void;
  onCollapse?: () => void;
}

export function PrList({
  id,
  groups,
  rows,
  connected,
  partial,
  empty,
  filters,
  authors,
  repos,
  renderRow,
  onFiltersChange,
  onClearFilters,
  onOpenSettings,
  onCollapse,
}: PrListProps) {
  const filterBar = (
    <PrFilterBar
      filters={filters}
      authors={authors}
      repos={repos}
      onChange={onFiltersChange}
    />
  );
  return (
    <div id={id} className="flex min-h-0 flex-1 flex-col">
      {!connected ? null : onCollapse ? (
        <div className="flex flex-none items-stretch">
          <div className="min-w-0 flex-1">{filterBar}</div>
          <div className="flex flex-none items-center border-b border-border bg-(--surface-column) pr-2">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Hide the pull request list"
              onClick={onCollapse}
            >
              <PanelLeftClose aria-hidden="true" />
            </Button>
          </div>
        </div>
      ) : (
        filterBar
      )}
      {partial && <PrPartialAlert />}
      <PrListScroll>
        {!connected ? (
          <ConnectSourceEmpty
            testId="pr-connect"
            description="GitHub is not connected. Connect it in Settings and the pull requests that wait on you land here."
            onOpenSettings={onOpenSettings}
          />
        ) : rows.length === 0 ? (
          <PrEmpty
            title={empty.title}
            description={empty.description}
            actions={
              empty.kind === "filtered" ? (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={onClearFilters}
                >
                  Clear filters
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div data-testid="pr-table">
            {groups.map((group) => (
              <ListGroup
                key={group.key}
                title={group.label}
                count={group.rows.length}
                testId="pr-group"
              >
                {group.rows.map(renderRow)}
              </ListGroup>
            ))}
          </div>
        )}
      </PrListScroll>
    </div>
  );
}
