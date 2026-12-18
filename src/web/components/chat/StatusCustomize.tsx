import { useId, useRef } from "react";
import { ArrowDown, ArrowUp, Settings2 } from "lucide-react";
import {
  DEFAULT_STATUS_SELECTION,
  STATUS_VALUES,
  canMoveStatusValue,
  moveStatusValue,
  toggleStatusValue,
  type StatusId,
} from "../../../shared/status-values.js";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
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

interface StatusCustomizeProps {
  selection: StatusId[];
  onChange: (selection: StatusId[]) => void;
}

export function StatusOptions({ selection, onChange }: StatusCustomizeProps) {
  const prefix = useId();
  const rows = [
    ...selection,
    ...STATUS_VALUES.map((value) => value.id).filter(
      (id) => !selection.includes(id),
    ),
  ];
  return (
    <div className="flex flex-col gap-1">
      {rows.map((id, index) => {
        const label = STATUS_VALUES.find((value) => value.id === id)?.label;
        const checked = index < selection.length;
        return (
          <div key={id} className="flex items-center gap-2">
            <Checkbox
              id={prefix + id}
              checked={checked}
              onCheckedChange={() => onChange(toggleStatusValue(selection, id))}
            />
            <Label className="min-h-7 flex-1" htmlFor={prefix + id}>
              {label}
            </Label>
            {id !== "context" &&
              ([-1, 1] as const).map((direction) => {
                const allowed = canMoveStatusValue(selection, id, direction);
                return (
                  <Button
                    key={direction}
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Move ${label} ${direction === -1 ? "up" : "down"}`}
                    aria-disabled={!allowed}
                    className="aria-disabled:pointer-events-none aria-disabled:opacity-50"
                    onClick={() => {
                      if (!allowed) return;
                      onChange(moveStatusValue(selection, id, direction));
                    }}
                  >
                    {direction === -1 ? <ArrowUp /> : <ArrowDown />}
                  </Button>
                );
              })}
          </div>
        );
      })}
      <Button
        type="button"
        className="mt-2 self-start"
        size="sm"
        onClick={() => onChange([...DEFAULT_STATUS_SELECTION])}
      >
        Reset
      </Button>
    </div>
  );
}

const heading = "Customize status bar";

export function StatusCustomize(props: StatusCustomizeProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const trigger = (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={heading}
      className="size-6 focus-visible:-outline-offset-2"
    >
      <Settings2 />
    </Button>
  );
  return (
    <>
      <div className="hidden @xl/chat:flex">
        <Popover>
          <PopoverTrigger asChild ref={triggerRef}>
            {trigger}
          </PopoverTrigger>
          <PopoverContent
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              triggerRef.current?.focus();
            }}
            side="top"
            align="end"
            aria-label={heading}
            className="max-h-(--chat-status-sheet) w-80 overflow-y-auto"
          >
            <h2 className="mb-3 text-sm font-medium">{heading}</h2>
            <StatusOptions {...props} />
          </PopoverContent>
        </Popover>
      </div>
      <div className="flex @xl/chat:hidden">
        <Sheet>
          <SheetTrigger asChild>{trigger}</SheetTrigger>
          <SheetContent
            side="bottom"
            aria-describedby={undefined}
            className="max-h-(--chat-status-sheet) overflow-y-auto rounded-t-lg p-5"
          >
            <SheetTitle>{heading}</SheetTitle>
            <StatusOptions {...props} />
          </SheetContent>
        </Sheet>
      </div>
    </>
  );
}
