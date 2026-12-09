import { ChevronDown } from "lucide-react";
import {
  REVIEW_TEXT_MAX,
  type ReviewFinding,
} from "../../../../shared/pr-review.js";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { PrSeverity } from "./PrSeverity";

interface PrFindingCardProps {
  finding: ReviewFinding;
  open: boolean;
  selected: boolean;
  posted: boolean;
  dismissed: boolean;
  text: string;
  onToggleOpen: () => void;
  onSelect: (selected: boolean) => void;
  onTextChange: (text: string) => void;
  onAsk: () => void;
  onRecheck: () => void;
  onDismiss: (dismissed: boolean) => void;
}

export function PrFindingCard({
  finding,
  open,
  selected,
  posted,
  dismissed,
  text,
  onToggleOpen,
  onSelect,
  onTextChange,
  onAsk,
  onRecheck,
  onDismiss,
}: PrFindingCardProps) {
  const where = `${finding.file}:${finding.line}`;
  return (
    <Card
      id={`pr-finding-${finding.id}`}
      tabIndex={0}
      className="scroll-mt-40 gap-3 px-4 py-3 shadow-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <div className="flex min-w-0 items-center gap-3 text-sm">
        <Checkbox
          checked={selected}
          disabled={dismissed}
          aria-label={`Post finding at ${where}`}
          onCheckedChange={(value) => onSelect(value === true)}
        />
        <PrSeverity severity={finding.severity} iconOnly />
        <span className="min-w-0 flex-1 font-mono text-xs wrap-anywhere text-muted-foreground">
          {where}
        </span>
        {finding.state && (
          <Badge tone={finding.state === "fixed" ? "success" : "neutral"}>
            {finding.state === "fixed" ? "Fixed" : "Open"}
          </Badge>
        )}
        {posted && <Badge tone="neutral">Posted</Badge>}
        {dismissed && <Badge tone="neutral">Dismissed</Badge>}
        <Button
          variant="ghost"
          size="icon-sm"
          aria-expanded={open}
          aria-label={`Finding at ${where}`}
          onClick={onToggleOpen}
        >
          <ChevronDown
            aria-hidden="true"
            className={open ? "rotate-180" : undefined}
          />
        </Button>
      </div>
      {!open && <p className="m-0 line-clamp-2 pl-14 text-sm">{text}</p>}
      {open && (
        <div className="flex flex-col gap-2 pl-14">
          <Textarea
            aria-label="Comment text"
            rows={2}
            maxLength={REVIEW_TEXT_MAX}
            value={text}
            onChange={(event) => onTextChange(event.target.value)}
          />
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <span className="text-xs text-muted-foreground">
              Why: {finding.reason}
            </span>
            <span className="flex gap-1">
              <Button variant="ghost" size="sm" onClick={onAsk}>
                Ask
              </Button>
              <Button variant="ghost" size="sm" onClick={onRecheck}>
                Recheck
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onDismiss(!dismissed)}
              >
                {dismissed ? "Restore" : "Dismiss"}
              </Button>
            </span>
          </div>
        </div>
      )}
    </Card>
  );
}
