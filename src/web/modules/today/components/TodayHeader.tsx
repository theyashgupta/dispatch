import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { P0_COUNTS, type TodayWindow } from "@/modules/today/domain/p0";

interface TodayHeaderProps {
  shown: number;
  poolSize: number;
  range: TodayWindow;
  onRangeChange: (range: TodayWindow) => void;
  count: number;
  onCountChange: (count: number) => void;
}

export function TodayHeader({
  shown,
  poolSize,
  range,
  onRangeChange,
  count,
  onCountChange,
}: TodayHeaderProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 p-(--space-lg)">
      <div className="flex min-w-0 items-baseline gap-1">
        <span className="font-semibold text-foreground">Top of your list</span>
        <span className="text-sm leading-(--line-body) text-muted-foreground">
          {shown} of {poolSize}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <ToggleGroup
          type="multiple"
          role="group"
          rovingFocus={false}
          variant="segmented"
          spacing={1}
          aria-label="Window"
          value={[range]}
          onValueChange={(values) => {
            const next = values.find((value) => value !== range);
            if (next === "today" || next === "week") onRangeChange(next);
          }}
        >
          <ToggleGroupItem value="today">Today</ToggleGroupItem>
          <ToggleGroupItem value="week">This week</ToggleGroupItem>
        </ToggleGroup>
        <Select
          value={String(count)}
          onValueChange={(value) => onCountChange(Number(value))}
        >
          <SelectTrigger aria-label="Rows marked P0" className="gap-1 px-2">
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            {P0_COUNTS.map((option) => (
              <SelectItem key={option} value={String(option)}>
                {option}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}
