import { Plus } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import type { Card as CardModel } from "../../../../shared/types.js";
import type { StartRequest } from "../../../../shared/start-request.js";
import { Button } from "@/components/ui/button";
import { startAnotherBlockedTitle } from "@/modules/detail/domain/pause-copy";

interface StartAnotherSessionButtonProps {
  card: CardModel;
  onStartRequest?: (req: string | StartRequest) => void;
  narrowPanel: boolean;
}

export function StartAnotherSessionButton({
  card,
  onStartRequest,
  narrowPanel,
}: StartAnotherSessionButtonProps) {
  const inFlight = card.provisioningStep != null;
  const blocked = startAnotherBlockedTitle(card);
  const reason = narrowPanel ? "Start another session" : undefined;

  return (
    <span title={blocked ?? undefined} className="flex">
      <Button
        variant="secondary"
        size={narrowPanel ? "icon-sm" : "sm"}
        disabled={inFlight || blocked !== null}
        onClick={() => onStartRequest?.({ cardId: card.id, newSession: true })}
        aria-label={blocked ? `Start another session. ${blocked}` : reason}
        title={blocked ?? reason}
      >
        {inFlight ? (
          <Spinner aria-hidden="true" />
        ) : (
          <Plus aria-hidden="true" />
        )}
        {!narrowPanel && "Start another session"}
      </Button>
    </span>
  );
}
