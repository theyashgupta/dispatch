import type { KeyboardEventHandler, Ref } from "react";
import { Search } from "lucide-react";
import type { PrFilters } from "../../../../shared/pr-rows.js";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
  authors: string[];
  repos: string[];
  onChange: (filters: PrFilters) => void;
  onSearchChange: (search: string) => void;
}

const ALL = "__all__";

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
  authors,
  repos,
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
        aria-label="Search pull requests or paste a URL"
        placeholder="Search pull requests or paste a URL"
        value={search}
        className="pl-8"
        onChange={(event) => onSearchChange(event.target.value)}
      />
    </div>
  );
  if (compact) {
    return (
      <div className="flex border-b border-border px-4 py-2">{searchField}</div>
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
      <Select
        value={filters.author === "" ? ALL : filters.author}
        onValueChange={(value) =>
          onChange({ ...filters, author: value === ALL ? "" : value })
        }
      >
        <SelectTrigger aria-label="Author" className="max-w-full flex-none">
          <SelectValue />
        </SelectTrigger>
        <SelectContent
          position="popper"
          className="max-w-(--radix-select-content-available-width)"
        >
          <SelectItem value={ALL}>All authors</SelectItem>
          {authors.map((author) => (
            <SelectItem key={author} value={author} className="break-all">
              {author}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select
        value={filters.repo === "" ? ALL : filters.repo}
        onValueChange={(value) =>
          onChange({ ...filters, repo: value === ALL ? "" : value })
        }
      >
        <SelectTrigger aria-label="Repository" className="max-w-full flex-none">
          <SelectValue />
        </SelectTrigger>
        <SelectContent
          position="popper"
          className="max-w-(--radix-select-content-available-width)"
        >
          <SelectItem value={ALL}>All repositories</SelectItem>
          {repos.map((repo) => (
            <SelectItem key={repo} value={repo} className="break-all">
              {repo}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="m-0 ml-auto hidden items-center gap-1.5 text-xs text-muted-foreground lg:flex">
        Grouped by your next step
        <span aria-hidden="true">·</span>
        <Kbd>j</Kbd>
        <Kbd>k</Kbd>
        move
        <Kbd>Enter</Kbd>
        open
      </p>
    </div>
  );
}
