import { Gauge } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useNow } from "@/components/ui/hooks/use-now";
import { messageTime } from "../../../../shared/message-time.js";
import type {
  LimitRecovery,
  LimitRecoveryUpdate,
} from "../../../../shared/limit-recovery.js";

interface UsageLimitRecoveryBannerProps {
  limited: boolean;
  recovery?: LimitRecovery;
  saving: boolean;
  onChange: (request: LimitRecoveryUpdate) => void;
}

/**
 * Keep manual recovery available when the provider has no reset time.
 *
 * @remarks Adapted from T3 Code UsageLimitRecoveryBanner. Recheck the deadline while the chat stays open.
 */
export function UsageLimitRecoveryBanner({
  limited,
  recovery,
  saving,
  onChange,
}: UsageLimitRecoveryBannerProps) {
  const now = useNow(limited && recovery !== undefined);
  if (!limited) return null;
  const time = messageTime(recovery?.resetAt);
  const passed = recovery && Date.parse(recovery.resetAt) <= now;
  const armed = recovery?.autoResume && !passed;
  const verb = passed ? "Reset" : armed ? "Resumes" : "Resets";
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-lg border bg-card px-3 py-2 text-sm text-foreground">
      <Gauge aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-auto wrap-anywhere">
        <div className="font-medium">Usage limit reached</div>
        <div className="text-xs text-muted-foreground">
          {time
            ? `${verb} ${time.tooltip}`
            : "Reset time unavailable; send a message to try again"}
        </div>
      </div>
      {time && recovery && (
        <Button
          type="button"
          size="sm"
          disabled={saving}
          onClick={() =>
            onChange({ resetAt: recovery.resetAt, autoResume: !armed })
          }
        >
          {saving
            ? "Saving..."
            : armed
              ? "Cancel auto-resume"
              : passed
                ? "Resume now"
                : "Resume at reset"}
        </Button>
      )}
    </div>
  );
}
