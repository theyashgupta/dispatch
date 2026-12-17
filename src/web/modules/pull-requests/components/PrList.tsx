import type { ReactNode, Ref } from "react";
import {
  CircleAlert,
  GitBranch,
  GitPullRequest,
  History,
  Link2,
  List,
  PanelLeftClose,
  SearchX,
  Unplug,
} from "lucide-react";
import { ErrorAlert } from "@/components/ErrorAlert";
import { Button } from "@/components/ui/button";
import { ItemGroup } from "@/components/ui/item";
import { cn } from "@/lib/utils";
import type { PrEmptyState } from "@/modules/pull-requests/domain/pr-list-copy";
import type {
  NextStepRow,
  NextStepSection,
} from "@/modules/pull-requests/domain/pr-list-rows";
import { PrEmpty } from "./PrEmpty";
import { PrPartialAlert } from "./PrPartialAlert";
import { PrListScroll } from "./PrListScroll";
import { PrStepIcon } from "./PrRow";

interface PrListProps {
  id: string;
  layout: "table" | "pane";
  sections: NextStepSection[];
  total: number;
  connected: boolean;
  partial: boolean;
  notice: string | null;
  searchMessage: string | null;
  filtered: boolean;
  empty: PrEmptyState;
  toolbar: ReactNode;
  renderRow: (entry: NextStepRow, section: NextStepSection) => ReactNode;
  onClearFilters: () => void;
  onOpenSettings: () => void;
  onRetry: () => void;
  onCollapse?: () => void;
  scrollRef: Ref<HTMLDivElement>;
  onScroll?: () => void;
}

const EMPTY_ICON: Record<PrEmptyState["kind"], ReactNode> = {
  filtered: <SearchX aria-hidden="true" />,
  error: <CircleAlert aria-hidden="true" />,
  "no-remote": <GitBranch aria-hidden="true" />,
  "no-rows": <GitPullRequest aria-hidden="true" />,
};

export function PrList({
  id,
  layout,
  sections,
  total,
  connected,
  partial,
  notice,
  searchMessage,
  filtered,
  empty,
  toolbar,
  renderRow,
  onClearFilters,
  onOpenSettings,
  onRetry,
  onCollapse,
  scrollRef,
  onScroll,
}: PrListProps) {
  const pane = layout === "pane";
  return (
    <div id={id} className="flex min-h-0 min-w-0 flex-1 flex-col">
      {pane && onCollapse && (
        <div className="flex h-12 flex-none items-center gap-2 border-b border-border px-4">
          <List aria-hidden="true" className="size-4 text-muted-foreground" />
          <h2 className="m-0 text-sm font-medium">Pull requests</h2>
          <span className="text-sm text-muted-foreground tabular-nums">
            {total}
          </span>
          <span className="flex-1" />
          {filtered ? (
            <Button variant="ghost" size="sm" onClick={onClearFilters}>
              Clear filters
            </Button>
          ) : null}
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Hide the pull request list"
            onClick={onCollapse}
          >
            <PanelLeftClose aria-hidden="true" />
          </Button>
        </div>
      )}
      {toolbar}
      {notice && <ErrorAlert>{notice}</ErrorAlert>}
      {partial && <PrPartialAlert />}
      <PrListScroll ref={scrollRef} onScroll={onScroll}>
        {searchMessage ? (
          <p
            role="status"
            className="m-0 px-4 py-6 text-sm text-muted-foreground"
          >
            {searchMessage}
          </p>
        ) : !connected ? (
          <PrEmpty
            icon={<Unplug aria-hidden="true" />}
            title="GitHub is not connected"
            description="Connect it in Settings and the pull requests that wait on you land here."
            actions={
              <Button variant="primary" onClick={onOpenSettings}>
                Open Settings
              </Button>
            }
          />
        ) : sections.length === 0 ? (
          <PrEmpty
            icon={EMPTY_ICON[empty.kind]}
            title={empty.title}
            description={empty.description}
            actions={
              empty.kind === "filtered" ? (
                <Button variant="secondary" onClick={onClearFilters}>
                  Clear filters
                </Button>
              ) : empty.kind === "error" ? (
                <Button variant="secondary" onClick={onRetry}>
                  Retry
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div data-testid="pr-table">
            {sections.map((section) => (
              <section
                key={section.step}
                aria-labelledby={`pr-step-${section.step}`}
                data-testid="pr-group"
              >
                <h3
                  id={`pr-step-${section.step}`}
                  className={cn(
                    "sticky top-0 z-10 m-0 flex items-center gap-2 border-b border-border bg-(--surface-column) font-medium",
                    pane ? "h-8 px-4 text-xs" : "h-10 px-4 text-sm md:px-6",
                  )}
                >
                  {section.step === "recent" ? (
                    <History aria-hidden="true" className="size-4" />
                  ) : section.step === "url" ? (
                    <Link2 aria-hidden="true" className="size-4" />
                  ) : (
                    <PrStepIcon step={section.step} />
                  )}
                  {section.label}
                  <span className="font-normal text-muted-foreground tabular-nums">
                    {section.rows.length}
                  </span>
                </h3>
                <ItemGroup>
                  {section.rows.map((entry) => renderRow(entry, section))}
                </ItemGroup>
              </section>
            ))}
          </div>
        )}
      </PrListScroll>
    </div>
  );
}
