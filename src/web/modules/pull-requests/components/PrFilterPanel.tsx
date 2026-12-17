import { useState, type KeyboardEvent } from "react";
import { ListFilter } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  changeGroup,
  type FilterGroup,
  type Selection,
} from "@/modules/pull-requests/domain/pr-filter";
import { PrAuthorAvatar } from "./PrAuthorAvatar";

interface PrFilterPanelProps {
  sheet: boolean;
  groups: FilterGroup[];
  selection: Selection;
  onSelection: (value: Selection) => void;
}

function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
  event.stopPropagation();
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  event.preventDefault();
  const boxes = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>('[role="checkbox"]'),
  );
  const index = boxes.findIndex((box) => box === event.target);
  const next = event.key === "ArrowDown" ? index + 1 : index - 1;
  boxes[next < 0 ? boxes.length - 1 : next % boxes.length]?.focus();
}

export function PrFilterPanel({
  sheet,
  groups,
  selection,
  onSelection,
}: PrFilterPanelProps) {
  const [search, setSearch] = useState("");
  const trigger = (
    <Button onKeyDown={(event) => event.stopPropagation()}>
      <ListFilter aria-hidden="true" />
      Filter
    </Button>
  );
  const content = (
    <div onKeyDown={moveFocus} className="text-sm">
      {groups.map((group) => {
        const options = group.searchable
          ? group.options.filter((option) =>
              option.label.toLowerCase().includes(search.trim().toLowerCase()),
            )
          : group.options;
        return (
          <fieldset
            key={group.key}
            className="m-0 min-w-0 border-0 border-b border-solid border-border px-3 py-2 last:border-b-0"
          >
            <legend className="sr-only">{group.label}</legend>
            <div className="mb-1 flex items-center gap-1 pl-2">
              <span className="mr-auto font-medium">{group.label}</span>
              <Button
                variant="ghost"
                size="sm"
                disabled={!group.options.length}
                onClick={() =>
                  onSelection(changeGroup(selection, group, "all"))
                }
              >
                Select all
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={!selection[group.key].length}
                onClick={() =>
                  onSelection(changeGroup(selection, group, "clear"))
                }
              >
                Clear
              </Button>
            </div>
            {group.searchable && (
              <Input
                type="search"
                aria-label="Search authors"
                placeholder="Search authors"
                className="mb-1"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            )}
            {options.length === 0 && (
              <p className="m-0 p-2 text-muted-foreground">
                {group.searchable ? "No matching authors" : "No options"}
              </p>
            )}
            {options.map((option) => (
              <label
                key={option.label}
                className="flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2 focus-within:bg-accent hover:bg-accent has-[button:focus-visible]:outline-2 has-[button:focus-visible]:-outline-offset-2 has-[button:focus-visible]:outline-ring"
              >
                <Checkbox
                  className="focus-visible:outline-none"
                  aria-label={option.label}
                  checked={option.checked}
                  onCheckedChange={() =>
                    onSelection(changeGroup(selection, group, option))
                  }
                />
                {option.avatar !== undefined && (
                  <PrAuthorAvatar
                    author={option.label}
                    authorAvatar={option.avatar}
                  />
                )}
                <span className="truncate" title={option.label}>
                  {option.label}
                </span>
                <span className="ml-auto text-xs text-muted-foreground tabular-nums">
                  {option.count}
                </span>
              </label>
            ))}
          </fieldset>
        );
      })}
    </div>
  );
  function resetSearch(open: boolean) {
    if (!open) setSearch("");
  }
  return sheet ? (
    <Sheet onOpenChange={resetSearch}>
      <SheetTrigger asChild>{trigger}</SheetTrigger>
      <SheetContent
        side="bottom"
        aria-describedby={undefined}
        className="max-h-(--dialog-max-height) gap-0 rounded-t-xl"
      >
        <SheetTitle className="border-b px-5 py-3">Filter</SheetTitle>
        <div className="overflow-y-auto overscroll-contain">{content}</div>
      </SheetContent>
    </Sheet>
  ) : (
    <Popover onOpenChange={resetSearch}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        aria-label="Filter"
        align="end"
        collisionPadding={12}
        className="max-h-(--radix-popover-content-available-height) w-88 overflow-y-auto overscroll-contain p-0"
      >
        {content}
      </PopoverContent>
    </Popover>
  );
}
