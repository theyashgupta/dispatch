import type { KeyboardEventHandler, Ref } from "react";
import { Search, X } from "lucide-react";
import type { PrFilters } from "../../../../shared/pr-rows.js";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  changeGroup,
  type FilterGroup,
  type Selection,
} from "@/modules/pull-requests/domain/pr-filter";
import { PrFilterPanel } from "./PrFilterPanel";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

interface PrFilterBarProps {
  compact: boolean;
  input: {
    ref: Ref<HTMLInputElement>;
    onKeyDown: KeyboardEventHandler<HTMLInputElement>;
  };
  filters: PrFilters;
  search: string;
  counts: { all: number; requested: number; mine: number };
  sheet: boolean;
  groups: FilterGroup[];
  selection: Selection;
  onSelection: (value: Selection) => void;
  onChange: (filters: PrFilters) => void;
  onSearchChange: (search: string) => void;
}

const SCOPES = [
  { value: "all", label: "All" },
  { value: "requested", label: "Requested" },
  { value: "mine", label: "Mine" },
] as const;

export function PrFilterBar({
  compact,
  input,
  filters,
  search,
  counts,
  sheet,
  groups,
  selection,
  onSelection,
  onChange,
  onSearchChange,
}: PrFilterBarProps) {
  const scope = filters.mine
    ? "mine"
    : filters.reviewRequested
      ? "requested"
      : "all";
  const searchField = (
    <div className="relative w-full max-w-80 min-w-40 flex-1">
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        {...input}
        type="search"
        aria-label="Search or paste a PR URL"
        placeholder="Search or paste a PR URL"
        value={search}
        className="pl-8"
        onChange={(event) => onSearchChange(event.target.value)}
      />
    </div>
  );
  const active = groups.filter((group) => selection[group.key].length);
  const chips = active.length > 0 && (
    <div className="flex w-full flex-wrap gap-1.5">
      {active.map((group) => (
        <Badge key={group.key} tone="accent" className="h-7 px-2" asChild>
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Clear ${group.label}`}
            onClick={() => onSelection(changeGroup(selection, group, "clear"))}
          >
            {group.label}: {selection[group.key].length}
            <X aria-hidden="true" />
          </Button>
        </Badge>
      ))}
    </div>
  );
  if (compact) {
    return (
      <div className="flex flex-none flex-wrap gap-2 border-b border-border px-4 py-2">
        {searchField}
        {chips}
      </div>
    );
  }
  return (
    <div className="flex flex-none flex-wrap items-center gap-2 border-b border-border px-4 py-3 md:px-6">
      <ToggleGroup
        type="single"
        variant="segmented"
        aria-label="Show"
        value={scope}
        onValueChange={(value) => {
          if (value === "") return;
          onChange({
            ...filters,
            mine: value === "mine",
            reviewRequested: value === "requested",
          });
        }}
      >
        {SCOPES.map(({ value, label }) => (
          <ToggleGroupItem key={value} value={value} className="gap-2">
            {label}
            <span className="text-muted-foreground tabular-nums">
              {counts[value]}
            </span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {searchField}
      <PrFilterPanel
        sheet={sheet}
        groups={groups}
        selection={selection}
        onSelection={onSelection}
      />
      <p className="m-0 ml-auto hidden items-center gap-1.5 text-xs text-muted-foreground lg:flex">
        Grouped by your next step
        <span aria-hidden="true">·</span>
        <Kbd>j</Kbd>
        <Kbd>k</Kbd>
        move
        <Kbd>Enter</Kbd>
        open
      </p>
      {chips}
    </div>
  );
}
