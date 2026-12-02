import type { ContinueAction } from "../../shared/types.js";
import { LoadingButton } from "@/components/LoadingButton";

interface SessionContinueButtonProps {
  action: ContinueAction;
  pending: boolean;
  disabled?: boolean;
  size?: "sm" | "md";
  onContinue: () => void;
}

export function SessionContinueButton({
  action,
  pending,
  disabled,
  size,
  onContinue,
}: SessionContinueButtonProps) {
  return (
    <span className="flex flex-wrap items-center gap-2">
      <LoadingButton
        variant="secondary"
        size={size}
        loading={pending}
        disabled={disabled}
        onClick={onContinue}
        data-testid="session-continue"
      >
        Use active account
      </LoadingButton>
      {action === "usage-unknown" && (
        <span className="text-xs text-muted-foreground">Usage unknown</span>
      )}
    </span>
  );
}
