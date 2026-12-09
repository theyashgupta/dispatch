import { Play } from "lucide-react";
import type { Card as CardModel } from "../../../../shared/types.js";
import { Button } from "@/components/ui/button";
import { runClaudeBlockedTitle } from "@/modules/detail/domain/pause-copy";

interface RunClaudeButtonProps {
  card: CardModel;
  onRunClaude: (id: string) => void;
  iconOnly?: boolean;
}

export function RunClaudeButton({
  card,
  onRunClaude,
  iconOnly = false,
}: RunClaudeButtonProps) {
  const blocked = runClaudeBlockedTitle(card);
  return (
    <span title={blocked ?? undefined} className="flex">
      <Button
        variant="secondary"
        size={iconOnly ? "icon-sm" : "sm"}
        disabled={blocked !== null}
        aria-label={
          blocked
            ? `Run Claude. ${blocked}`
            : iconOnly
              ? "Run Claude"
              : undefined
        }
        title={iconOnly && !blocked ? "Run Claude" : undefined}
        onClick={() => onRunClaude(card.id)}
      >
        <Play aria-hidden="true" />
        {!iconOnly && "Run Claude"}
      </Button>
    </span>
  );
}
