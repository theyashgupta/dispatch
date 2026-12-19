import { Play } from "lucide-react";
import type { Card as CardModel } from "../../../../shared/types.js";
import { Button } from "@/components/ui/button";
import {
  cardAgentLabel,
  runClaudeBlockedTitle,
} from "@/modules/detail/domain/pause-copy";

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
  const agentLabel = cardAgentLabel(card);
  const label = `Run ${agentLabel}`;
  const blocked = runClaudeBlockedTitle(card, agentLabel);
  return (
    <span title={blocked ?? undefined} className="flex">
      <Button
        variant="secondary"
        size={iconOnly ? "icon-sm" : "sm"}
        disabled={blocked !== null}
        aria-label={
          blocked ? `${label}. ${blocked}` : iconOnly ? label : undefined
        }
        title={iconOnly && !blocked ? label : undefined}
        onClick={() => onRunClaude(card.id)}
      >
        <Play aria-hidden="true" />
        {!iconOnly && label}
      </Button>
    </span>
  );
}
